using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace MLC.RulesEngine.Core.Publication
{
    public static class PublicationSchema
    {
        public const string Revision = "mlc_rulerevision";
        public const string Pointer = "mlc_publishedrevision";
        public const string Number = "mlc_publishedversion";
        public const string PublishHash = "mlc_publishhash";
        public const string DraftStamp = "mlc_draftstamp";
        public const string DraftOf = "mlc_draftof";
        public const string DraftBaseVersion = "mlc_draftbaseversion";
        public const string Lock = "mlc_publicationlock";
        public const string RuleSet = "mlc_ruleset";
        public const string LastImportedFrom = "mlc_lastimportedfrom";
        public const string LastImportedOn = "mlc_lastimportedon";
        public const string SourceEnvironment = "mlc_sourceenvironment";
        public const string SourceVersion = "mlc_sourceversion";
        public const string SourceHash = "mlc_sourcehash";
        public static readonly Guid LockId = new Guid("7e0d7362-c0fd-44ab-a8a1-aecb70d86a79");
        public static readonly string[] ConfigTables = { "mlc_rule", "mlc_conditiongroup", "mlc_rulecondition",
            "mlc_searchcriteriagroup", "mlc_searchcriterion", "mlc_nodefiltergroup", "mlc_nodefiltercriterion",
            "mlc_ruleaction", "mlc_localizedmessage", "mlc_tableconfig",
            "mlc_actionconditiongroup", "mlc_actionconditiontest" };
        public static bool IsConfig(string entity) => ConfigTables.Contains(entity);
        public static bool IsProtected(string field) => field == Pointer || field == Number || field == DraftStamp || field == DraftOf || field == DraftBaseVersion || field == RuleSet;
        /// <summary>Whether a snapshot carries this column of a configuration row: authored mlc_ columns and status, never the row id or publication state.</summary>
        public static bool IsCaptured(string entity, string field) =>
            (field.StartsWith("mlc_", StringComparison.Ordinal) || field == "statuscode") &&
            field != entity + "id" && !IsProtected(field) && field != PublishHash;
    }

    [DataContract]
    public sealed class SnapshotValue
    {
        [DataMember] public string Kind { get; set; }
        [DataMember] public string Value { get; set; }
        [DataMember(EmitDefaultValue = false)] public string Entity { get; set; }

        public static SnapshotValue From(object value)
        {
            if (value == null) return new SnapshotValue { Kind = "null" };
            if (value is EntityReference r) return new SnapshotValue { Kind = "reference", Value = r.Id.ToString(), Entity = r.LogicalName };
            if (value is OptionSetValue o) return new SnapshotValue { Kind = "option", Value = o.Value.ToString(CultureInfo.InvariantCulture) };
            if (value is OptionSetValueCollection os) return new SnapshotValue { Kind = "options", Value = string.Join(",", os.Select(x => x.Value).OrderBy(x => x)) };
            if (value is DateTime dt) return new SnapshotValue { Kind = "date", Value =
                (dt.Kind == DateTimeKind.Unspecified ? DateTime.SpecifyKind(dt, DateTimeKind.Utc) : dt.ToUniversalTime()).ToString("O") };
            if (value is Money money) return new SnapshotValue { Kind = "money", Value = money.Value.ToString(CultureInfo.InvariantCulture) };
            var kind = value is string ? "string" : value is Guid ? "guid" : value is bool ? "bool" :
                value is int ? "int" : value is long ? "long" : value is decimal ? "decimal" : value is double ? "double" : null;
            if (kind == null) throw new InvalidPluginExecutionException("Unsupported published value: " + value.GetType().Name);
            return new SnapshotValue { Kind = kind, Value = Convert.ToString(value, CultureInfo.InvariantCulture) };
        }

        public object ToSdk()
        {
            switch (Kind)
            {
                case "null": return null;
                case "reference": return new EntityReference(Entity, Guid.Parse(Value));
                case "option": return new OptionSetValue(int.Parse(Value, CultureInfo.InvariantCulture));
                case "options": return new OptionSetValueCollection((Value ?? "").Split(',').Where(x => x.Length > 0).Select(x => new OptionSetValue(int.Parse(x, CultureInfo.InvariantCulture))).ToList());
                case "date": return DateTime.Parse(Value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind);
                case "money": return new Money(decimal.Parse(Value, CultureInfo.InvariantCulture));
                case "guid": return Guid.Parse(Value);
                case "bool": return bool.Parse(Value);
                case "int": return int.Parse(Value, CultureInfo.InvariantCulture);
                case "long": return long.Parse(Value, CultureInfo.InvariantCulture);
                case "decimal": return decimal.Parse(Value, CultureInfo.InvariantCulture);
                case "double": return double.Parse(Value, CultureInfo.InvariantCulture);
                case "string": return Value;
                default: throw new InvalidPluginExecutionException("Unknown published value type.");
            }
        }
    }

    [DataContract]
    public sealed class SnapshotRow
    {
        [DataMember] public string Entity { get; set; }
        [DataMember] public Guid Id { get; set; }
        [DataMember] public Dictionary<string, SnapshotValue> Attributes { get; set; }
        public Microsoft.Xrm.Sdk.Entity ToSdk()
        {
            var row = new Microsoft.Xrm.Sdk.Entity(Entity, Id);
            foreach (var a in Attributes) row[a.Key] = a.Value.ToSdk();
            return row;
        }
    }

    [DataContract]
    public sealed class RuleSnapshot
    {
        [DataMember] public int Format { get; set; } = 1;
        [DataMember] public Guid RuleId { get; set; }
        [DataMember] public List<SnapshotRow> Rows { get; set; } = new List<SnapshotRow>();
        public string Serialize()
        {
            using (var stream = new MemoryStream())
            {
                new DataContractJsonSerializer(typeof(RuleSnapshot)).WriteObject(stream, this);
                return Encoding.UTF8.GetString(stream.ToArray());
            }
        }
        public static RuleSnapshot Parse(string json, Guid ruleId)
        {
            try
            {
                using (var stream = new MemoryStream(Encoding.UTF8.GetBytes(json ?? "")))
                {
                    var value = (RuleSnapshot)new DataContractJsonSerializer(typeof(RuleSnapshot)).ReadObject(stream);
                    if (value.Format != 1 || value.RuleId != ruleId || value.Rows == null ||
                        value.Rows.Count(r => r.Entity == "mlc_rule" && r.Id == ruleId) != 1 ||
                        value.Rows.Any(r => !PublicationSchema.IsConfig(r.Entity) || r.Attributes == null) ||
                        value.Rows.GroupBy(r => r.Entity + r.Id).Any(g => g.Count() != 1))
                        throw new SerializationException("Invalid revision structure.");
                    return value;
                }
            }
            catch (Exception e) when (!(e is InvalidPluginExecutionException))
            { throw new InvalidPluginExecutionException("The published rule revision cannot be read. Its draft was not used as a fallback.", e); }
        }
        public string Hash()
        {
            using (var sha = SHA256.Create())
                return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(Serialize()))).Replace("-", "").ToLowerInvariant();
        }

        public static RuleSnapshot Capture(IOrganizationService service, Guid ruleId, bool includeConfigs = true)
            => Capture(service, service.Retrieve("mlc_rule", ruleId, new ColumnSet(true)), includeConfigs);

        // Load ownership edges in batches before examining dependencies of multiple published rules.
        public static Dictionary<Guid, RuleSnapshot> CaptureAuthoredGraphs(IOrganizationService service, List<Entity> headers)
        {
            var rows = headers.ToDictionary(row => row.LogicalName + row.Id);
            var pending = headers;
            while (pending.Count > 0)
            {
                var next = new List<Entity>();
                foreach (var edge in Edges)
                {
                    var parents = pending.Where(row => row.LogicalName == edge.Parent).Select(row => row.Id).ToArray();
                    for (var start = 0; start < parents.Length; start += 500)
                    {
                        var query = new QueryExpression(edge.Child) { ColumnSet = new ColumnSet(true) };
                        query.Criteria.AddCondition(edge.Lookup, ConditionOperator.In, parents.Skip(start).Take(500).Cast<object>().ToArray());
                        foreach (var child in QueryAll(service, query))
                            if (!rows.ContainsKey(child.LogicalName + child.Id))
                            { rows.Add(child.LogicalName + child.Id, child); next.Add(child); }
                    }
                }
                pending = next;
            }
            var cached = new SnapshotService(service, rows.Values);
            return headers.ToDictionary(header => header.Id, header => Capture(cached, header, includeConfigs: false));
        }

        public static RuleSnapshot Capture(IOrganizationService service, Entity header, bool includeConfigs = true)
        {
            var ruleId = header.Id;
            var result = new RuleSnapshot { RuleId = ruleId };
            var pending = new Queue<Entity>();
            var seen = new HashSet<string>();
            pending.Enqueue(header);
            if (includeConfigs)
            {
                var candidate = Validation.RuleValidationLoader.Load(service, ruleId);
                foreach (var node in candidate.Configs.Nodes)
                    pending.Enqueue(service.Retrieve("mlc_tableconfig", node.Id, new ColumnSet(true)));
            }
            while (pending.Count > 0)
            {
                var row = pending.Dequeue();
                if (!seen.Add(row.LogicalName + row.Id)) continue;
                if (seen.Count > 10000) throw new InvalidPluginExecutionException("Rule revision exceeds 10,000 configuration records.");
                var attrs = row.Attributes.Where(a => PublicationSchema.IsCaptured(row.LogicalName, a.Key))
                    .OrderBy(a => a.Key, StringComparer.Ordinal).ToDictionary(a => a.Key, a => SnapshotValue.From(a.Value));
                if (row.LogicalName == "mlc_rule") attrs["statuscode"] = SnapshotValue.From(new OptionSetValue(753840000));
                result.Rows.Add(new SnapshotRow { Entity = row.LogicalName, Id = row.Id, Attributes = attrs });
                foreach (var reference in row.Attributes.Values.OfType<EntityReference>().Where(r => includeConfigs && r.LogicalName == "mlc_tableconfig"))
                    if (!seen.Contains(reference.LogicalName + reference.Id)) pending.Enqueue(service.Retrieve(reference.LogicalName, reference.Id, new ColumnSet(true)));
                foreach (var edge in Edges.Where(e => e.Parent == row.LogicalName))
                {
                    var query = new QueryExpression(edge.Child) { ColumnSet = new ColumnSet(true) };
                    query.Criteria.AddCondition(edge.Lookup, ConditionOperator.Equal, row.Id);
                    foreach (var child in QueryAll(service, query)) pending.Enqueue(child);
                }
            }
            // Mapping/template references may name nodes outside the rule's selected root.
            result.Rows = result.Rows.OrderBy(r => r.Entity, StringComparer.Ordinal).ThenBy(r => r.Id).ToList();
            return result;
        }

        public sealed class Edge
        {
            public Edge(string parent, string child, string lookup) { Parent = parent; Child = child; Lookup = lookup; }
            public string Parent; public string Child; public string Lookup;
        }
        public static readonly Edge[] Edges = {
            new Edge("mlc_rule", "mlc_conditiongroup", "mlc_rule"), new Edge("mlc_rule", "mlc_ruleaction", "mlc_rule"),
            new Edge("mlc_conditiongroup", "mlc_rulecondition", "mlc_conditiongroup"),
            new Edge("mlc_conditiongroup", "mlc_nodefiltergroup", "mlc_conditiongroup"),
            new Edge("mlc_rulecondition", "mlc_searchcriteriagroup", "mlc_rulecondition"),
            new Edge("mlc_rulecondition", "mlc_nodefiltergroup", "mlc_rulecondition"),
            new Edge("mlc_searchcriteriagroup", "mlc_searchcriterion", "mlc_criteriagroup"),
            new Edge("mlc_searchcriteriagroup", "mlc_searchcriteriagroup", "mlc_parentcriteriagroup"),
            new Edge("mlc_nodefiltergroup", "mlc_nodefiltergroup", "mlc_parentfiltergroup"),
            new Edge("mlc_nodefiltergroup", "mlc_nodefiltercriterion", "mlc_filtergroup"),
            new Edge("mlc_nodefiltercriterion", "mlc_nodefiltergroup", "mlc_owningcriterion"),
            new Edge("mlc_ruleaction", "mlc_localizedmessage", "mlc_ruleaction"),
            new Edge("mlc_ruleaction", "mlc_nodefiltergroup", "mlc_ruleaction"),
            new Edge("mlc_ruleaction", "mlc_actionconditiongroup", "mlc_ruleaction"),
            new Edge("mlc_actionconditiongroup", "mlc_actionconditiontest", "mlc_actionconditiongroup"),
            new Edge("mlc_tableconfig", "mlc_tableconfig", "mlc_parenttable") };

        public static List<Entity> QueryAll(IOrganizationService service, QueryExpression query)
        {
            var rows = new List<Entity>();
            query.PageInfo = new PagingInfo { Count = 5000, PageNumber = 1 };
            while (true)
            {
                var page = service.RetrieveMultiple(query); rows.AddRange(page.Entities);
                if (!page.MoreRecords) return rows;
                query.PageInfo.PageNumber++; query.PageInfo.PagingCookie = page.PagingCookie;
            }
        }
    }
}
