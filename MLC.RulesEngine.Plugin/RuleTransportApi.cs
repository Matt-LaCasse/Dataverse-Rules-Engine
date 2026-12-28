using System;
using System.Collections.Generic;
using System.Linq;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using MLC.RulesEngine.Core.Publication;
using MLC.RulesEngine.Plugin.DataUpdates;
using MLC.RulesEngine.Plugin.Publication;

namespace MLC.RulesEngine.Plugin
{
    // Main-operation handler for moving rules between environments. One rule per call.
    public sealed class RuleTransportApi : PluginBase
    {
        public RuleTransportApi() : base(typeof(RuleTransportApi)) { }

        protected override void ExecuteCdsPlugin(ILocalPluginContext local)
        {
            var context = local.PluginExecutionContext;
            switch (context.MessageName)
            {
                case "mlc_ExportRule":
                    Export(local);
                    break;
                case "mlc_ImportRule":
                    Import(local);
                    break;
                case "mlc_ArchiveRule":
                    context.OutputParameters["Result"] = RuleArchive.Run(context, local.SystemUserService, RuleId(context)).Serialize();
                    break;
                default:
                    throw new InvalidPluginExecutionException("Unknown rule transport operation.");
            }
        }

        private static Guid RuleId(IPluginExecutionContext context)
        {
            if (!context.InputParameters.TryGetValue("RuleId", out var raw) || !Guid.TryParse(raw as string, out var ruleId))
                throw new InvalidPluginExecutionException("RuleId is required.");
            return ruleId;
        }

        private static void Export(ILocalPluginContext local)
        {
            var context = local.PluginExecutionContext;
            var service = local.SystemUserService;
            var header = service.Retrieve("mlc_rule", RuleId(context), new ColumnSet(true));
            context.OutputParameters["Entry"] = BuildEntry(service, header).Serialize();
        }

        private static void Import(ILocalPluginContext local)
        {
            var context = local.PluginExecutionContext;
            var inputs = context.InputParameters;
            var entry = inputs.TryGetValue("Entry", out var raw) ? raw as string : null;
            if (string.IsNullOrWhiteSpace(entry)) throw new InvalidPluginExecutionException("Entry is required.");
            var source = inputs.TryGetValue("SourceEnvironment", out var environment) ? environment as string : null;
            if (string.IsNullOrWhiteSpace(source)) throw new InvalidPluginExecutionException("SourceEnvironment is required.");
            Guid? team = null;
            if (inputs.TryGetValue("OwnerTeamId", out var owner) && !string.IsNullOrWhiteSpace(owner as string))
                team = Guid.TryParse((string)owner, out var id) ? id : throw new InvalidPluginExecutionException("OwnerTeamId is not a team id.");
            var result = RuleImport.Run(context, local.SystemUserService, TransportEntry.Parse(entry), new ImportOptions {
                SourceEnvironment = source.Trim(),
                ValidateOnly = inputs.TryGetValue("ValidateOnly", out var validateOnly) && validateOnly is bool dryRun && dryRun,
                OverwriteTargetChanges = inputs.TryGetValue("OverwriteTargetChanges", out var overwrite) && overwrite is bool replace && replace,
                OwnerTeamId = team,
                Updates = DataUpdateRegistry.All
            });
            // A caller importing inside its own transaction needs a refusal to roll that transaction back.
            if (inputs.TryGetValue("FailOnRefusal", out var fail) && fail is bool failOnRefusal && failOnRefusal && result.Refused)
                throw new InvalidPluginExecutionException(string.Join(" ", result.Messages));
            context.OutputParameters["Result"] = result.Serialize();
        }

        public static TransportEntry BuildEntry(IOrganizationService service, Entity header)
        {
            if (header.GetAttributeValue<EntityReference>(PublicationSchema.DraftOf) != null)
                throw new InvalidPluginExecutionException("This is a working draft; only published rules can be exported.");
            var status = header.GetAttributeValue<OptionSetValue>("statuscode")?.Value;
            if (status != 753840000)
                throw new InvalidPluginExecutionException(status == 2
                    ? "This rule is archived; only published rules can be exported."
                    : "This rule is not published; only published rules can be exported.");

            // The revision is what enforces, not the live rows (which a working draft may have moved on from).
            var definition = PublishedRules.Read(service, header);
            string hash;
            if (definition != null)
                hash = service.Retrieve(PublicationSchema.Revision, header.GetAttributeValue<EntityReference>(PublicationSchema.Pointer).Id,
                    new ColumnSet("mlc_hash")).GetAttributeValue<string>("mlc_hash");
            else
            {
                definition = RuleSnapshot.Capture(service, header.Id);
                hash = definition.Hash();
            }

            return new TransportEntry
            {
                EngineVersion = TransportEntry.InstalledEngineVersion(service),
                Id = header.Id,
                Name = header.GetAttributeValue<string>("mlc_name"),
                RuleSet = RuleSetName(service, header),
                Version = header.GetAttributeValue<int>(PublicationSchema.Number),
                Hash = hash,
                Definition = definition,
                Schedule = Schedule(service, header.Id),
                RecordReferences = RecordReferenceScanner.Find(definition, LookupTargets(service))
            };
        }

        /// <summary>This environment's lookup metadata for the record reference scan: (table, column) gives the column's target tables, read once per column.</summary>
        internal static Func<string, string, List<string>> LookupTargets(IOrganizationService service)
        {
            var cache = new Dictionary<string, List<string>>();
            return (table, column) =>
            {
                var key = table + "." + column;
                if (!cache.TryGetValue(key, out var targets))
                    cache[key] = targets = Targets(service, table, column);
                return targets;
            };
        }

        private static string RuleSetName(IOrganizationService service, Entity header)
        {
            var set = header.GetAttributeValue<EntityReference>(PublicationSchema.RuleSet);
            return set == null ? null : service.Retrieve(set.LogicalName, set.Id, new ColumnSet("mlc_name")).GetAttributeValue<string>("mlc_name");
        }

        // Definition only: when it next runs and what it last did belong to the environment it runs in.
        internal static TransportSchedule Schedule(IOrganizationService service, Guid ruleId)
        {
            var query = new QueryExpression("mlc_ruleschedule") { TopCount = 1,
                ColumnSet = new ColumnSet("mlc_on", "mlc_pattern", "mlc_every", "mlc_timeofday", "mlc_daysofweek", "mlc_dayofmonth") };
            query.Criteria.AddCondition("mlc_rule", ConditionOperator.Equal, ruleId);
            var row = service.RetrieveMultiple(query).Entities.FirstOrDefault();
            if (row == null) return null;
            var days = row.GetAttributeValue<OptionSetValueCollection>("mlc_daysofweek");
            return new TransportSchedule
            {
                On = row.GetAttributeValue<bool>("mlc_on"),
                Pattern = row.GetAttributeValue<OptionSetValue>("mlc_pattern")?.Value,
                Every = row.GetAttributeValue<int?>("mlc_every"),
                TimeOfDay = row.GetAttributeValue<string>("mlc_timeofday"),
                DaysOfWeek = days == null || days.Count == 0 ? null : string.Join(",", days.Select(d => d.Value).OrderBy(d => d)),
                DayOfMonth = row.GetAttributeValue<int?>("mlc_dayofmonth")
            };
        }

        // The tables a lookup column can point at; empty for a column that is not a lookup (or is not found).
        private static List<string> Targets(IOrganizationService service, string table, string column)
        {
            try
            {
                var response = (RetrieveAttributeResponse)service.Execute(new RetrieveAttributeRequest {
                    EntityLogicalName = table, LogicalName = column, RetrieveAsIfPublished = true });
                return (response.AttributeMetadata as LookupAttributeMetadata)?.Targets?.ToList() ?? new List<string>();
            }
            catch (System.ServiceModel.FaultException) { return new List<string>(); }
        }
    }
}
