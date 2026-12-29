using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.Serialization.Json;
using System.Text;
using MLC.RulesEngine.Core.Publication;
using MLC.RulesEngine.Plugin;
using MLC.RulesEngine.Plugin.Publication;
using FakeXrmEasy;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Xunit;

namespace MLC.RulesEngine.Tests
{
    public class RuleTransportImportTests
    {
        private const int Published = 753840000;
        private static readonly Guid Caller = Guid.NewGuid();

        // The target environment: no rules, the shared root model, the installed solution version and
        // metadata for account (name, primarycontactid -> contact) and contact. The caller holds Create on Rule.
        private static TransactionalPluginContext Target(params Entity[] extra) => Target(true, extra);

        private static TransactionalPluginContext Target(bool canCreateRules, params Entity[] extra)
        {
            var context = RuleRevisionTests.Context();
            var service = context.GetOrganizationService();
            service.Create(new Entity("solution", Guid.NewGuid()) { ["uniquename"] = "mlc_RulesEngine", ["version"] = "0.1.0.2" });
            foreach (var row in extra) service.Create(row);
            var tables = PublicationSchema.ConfigTables.Concat(new[] { PublicationSchema.Revision }).Select((table, index) => Metadata(table, 10000 + index)).ToList();
            var account = Metadata("account", 1);
            typeof(EntityMetadata).GetProperty("Attributes").SetValue(account, new AttributeMetadata[] {
                new StringAttributeMetadata { LogicalName = "name" },
                new LookupAttributeMetadata { LogicalName = "primarycontactid", Targets = new[] { "contact" } } });
            tables.Add(account);
            tables.Add(Metadata("contact", 2));
            var byName = tables.ToDictionary(entity => entity.LogicalName);
            context.AddExecutionMock<RetrieveEntityRequest>(request => new RetrieveEntityResponse {
                Results = new ParameterCollection { ["EntityMetadata"] = byName[((RetrieveEntityRequest)request).LogicalName] } });
            context.AddExecutionMock<RetrieveAttributeRequest>(request => {
                var attribute = (RetrieveAttributeRequest)request;
                var metadata = byName.TryGetValue(attribute.EntityLogicalName, out var entity)
                    ? entity.Attributes.FirstOrDefault(a => a.LogicalName == attribute.LogicalName) : null;
                return new RetrieveAttributeResponse { Results = new ParameterCollection {
                    ["AttributeMetadata"] = metadata ?? new StringAttributeMetadata { LogicalName = attribute.LogicalName } } };
            });
            context.AddExecutionMock<RetrieveUserPrivilegeByPrivilegeNameRequest>(request => {
                var asked = (RetrieveUserPrivilegeByPrivilegeNameRequest)request;
                var granted = canCreateRules && asked.UserId == Caller && asked.PrivilegeName == "prvCreatemlc_rule";
                return new RetrieveUserPrivilegeByPrivilegeNameResponse { Results = new ParameterCollection {
                    ["RolePrivileges"] = granted ? new[] { new RolePrivilege { Depth = PrivilegeDepth.Global, PrivilegeId = Guid.NewGuid() } } : new RolePrivilege[0] } };
            });
            return context;
        }

        private static EntityMetadata Metadata(string table, int code)
        {
            var entity = new EntityMetadata { LogicalName = table };
            typeof(EntityMetadata).GetProperty("ObjectTypeCode").SetValue(entity, (int?)code);
            typeof(EntityMetadata).GetProperty("PrimaryIdAttribute").SetValue(entity, table + "id");
            typeof(EntityMetadata).GetProperty("Attributes").SetValue(entity, new AttributeMetadata[0]);
            return entity;
        }

        // A published rule in the source environment, exported.
        private static TransportEntry Source(Action<List<Entity>> change = null, Guid? id = null, string name = "Live", params Entity[] extra)
        {
            var ruleId = id ?? Guid.NewGuid(); var rows = RuleRevisionTests.Rule(ruleId, name);
            change?.Invoke(rows);
            var context = RuleTransportExportTests.Prepare(rows, extra);
            RuleRevisionTests.Freeze(context.GetOrganizationService(), ruleId, 4);
            return RuleTransportExportTests.Export(context, ruleId);
        }

        private static ImportResult Import(TransactionalPluginContext context, TransportEntry entry, bool validateOnly = false, bool overwrite = false, Guid? team = null, bool? failOnRefusal = null)
        {
            var inputs = new ParameterCollection { { "Entry", entry.Serialize() }, { "SourceEnvironment", "https://source.crm.dynamics.com" } };
            if (validateOnly) inputs["ValidateOnly"] = true;
            if (overwrite) inputs["OverwriteTargetChanges"] = true;
            if (team != null) inputs["OwnerTeamId"] = team.ToString();
            if (failOnRefusal != null) inputs["FailOnRefusal"] = failOnRefusal.Value;
            var request = new XrmFakedPluginExecutionContext { Stage = 30, MessageName = "mlc_ImportRule", InitiatingUserId = Caller,
                InputParameters = inputs, OutputParameters = new ParameterCollection() };
            context.ExecuteTransactional<RuleTransportApi>(request);
            using (var stream = new MemoryStream(Encoding.UTF8.GetBytes((string)request.OutputParameters["Result"])))
                return (ImportResult)new DataContractJsonSerializer(typeof(ImportResult)).ReadObject(stream);
        }

        private static List<Entity> All(IOrganizationService service, string table) =>
            service.RetrieveMultiple(new QueryExpression(table) { ColumnSet = new ColumnSet(true) }).Entities.ToList();

        private static Entity Header(IOrganizationService service, Guid id) => service.Retrieve("mlc_rule", id, new ColumnSet(true));

        private static string PublishedMessage(IOrganizationService service, Guid id) =>
            PublishedRules.Read(service, Header(service, id)).Rows.Single(row => row.Entity == "mlc_ruleaction").ToSdk().GetAttributeValue<string>("mlc_message");

        // A second version of the same source rule: a changed action message, published as version 5.
        private static TransportEntry Changed(TransportEntry entry, string message = "Changed")
        {
            var next = TransportEntry.Parse(entry.Serialize());
            next.Definition.Rows.Single(row => row.Entity == "mlc_ruleaction").Attributes["mlc_message"] = SnapshotValue.From(message);
            next.Hash = next.Definition.Hash();
            next.Version = entry.Version + 1;
            return next;
        }

        private static Guid OpenDraft(TransactionalPluginContext context, Guid ruleId)
        {
            context.AddExecutionMock<RetrievePrincipalAccessRequest>(_ => new RetrievePrincipalAccessResponse {
                Results = new ParameterCollection { { "AccessRights", AccessRights.ReadAccess | AccessRights.WriteAccess } } });
            var request = new XrmFakedPluginExecutionContext { Stage = 30, MessageName = "mlc_OpenRuleDraft", InitiatingUserId = Caller,
                InputParameters = new ParameterCollection { { "RuleId", ruleId.ToString() } }, OutputParameters = new ParameterCollection() };
            context.ExecuteTransactional<RuleRevisionApi>(request);
            return Guid.Parse((string)request.OutputParameters["DraftId"]);
        }

        [Fact]
        public void New_rule_is_created_published_with_the_source_id_and_private_models()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();

            var result = Import(context, entry);

            Assert.Equal("created", result.Outcome);
            Assert.Equal(entry.Id, result.RuleId);
            Assert.Equal("Live", result.Name);
            Assert.Equal(1, result.TargetVersion);
            var header = Header(service, entry.Id);
            Assert.Equal(Published, header.GetAttributeValue<OptionSetValue>("statuscode").Value);
            Assert.Equal(1, header.GetAttributeValue<int>(PublicationSchema.Number));
            Assert.Equal(new EntityReference("systemuser", Caller), header.GetAttributeValue<EntityReference>("ownerid"));
            Assert.Null(RuleDrafts.Find(service, entry.Id));
            var root = header.GetAttributeValue<EntityReference>("mlc_roottableconfig");
            Assert.NotEqual(entry.Definition.Rows.Single(row => row.Entity == "mlc_tableconfig").Id, root.Id);
            Assert.True(service.Retrieve("mlc_tableconfig", root.Id, new ColumnSet("mlc_isprivate")).GetAttributeValue<bool>("mlc_isprivate"));
            Assert.Equal("Live", PublishedMessage(service, entry.Id));
            Assert.Equal(entry.Id, PublishedRules.Read(service, header).RuleId);
        }

        [Fact]
        public void Same_entry_twice_reports_unchanged_and_writes_nothing()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);

            var result = Import(context, entry);

            Assert.Equal("unchanged", result.Outcome);
            Assert.Equal(1, result.TargetVersion);
            Assert.Single(All(service, PublicationSchema.Revision));
            Assert.Single(All(service, "mlc_rule"));
        }

        [Fact]
        public void Changed_entry_updates_and_leaves_no_working_draft()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            var models = All(service, "mlc_tableconfig").Count;

            var result = Import(context, Changed(entry));

            Assert.Equal("updated", result.Outcome);
            Assert.Equal(2, result.TargetVersion);
            Assert.Null(RuleDrafts.Find(service, entry.Id));
            Assert.Single(All(service, "mlc_rule"));
            Assert.Equal(models, All(service, "mlc_tableconfig").Count);
            var header = Header(service, entry.Id);
            Assert.Equal(Published, header.GetAttributeValue<OptionSetValue>("statuscode").Value);
            Assert.Equal(2, header.GetAttributeValue<int>(PublicationSchema.Number));
            Assert.Equal("Changed", PublishedMessage(service, entry.Id));
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void Open_working_draft_is_a_conflict_unless_overwrite(bool overwrite)
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            OpenDraft(context, entry.Id);

            var result = Import(context, Changed(entry), overwrite: overwrite);

            if (!overwrite)
            {
                Assert.Equal("conflict", result.Outcome);
                Assert.Contains("working draft", Assert.Single(result.Messages));
                Assert.NotNull(RuleDrafts.Find(service, entry.Id));
                Assert.Equal("Live", PublishedMessage(service, entry.Id));
                return;
            }
            Assert.Equal("updated", result.Outcome);
            Assert.Null(RuleDrafts.Find(service, entry.Id));
            Assert.Single(All(service, "mlc_rule"));
            Assert.Equal("Changed", PublishedMessage(service, entry.Id));
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void Rule_published_in_the_target_is_a_conflict_unless_overwrite(bool overwrite)
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            RuleRevisionTests.Freeze(service, entry.Id, 2); // a publish made in the target carries no source hash

            var result = Import(context, Changed(entry), overwrite: overwrite);

            if (!overwrite)
            {
                Assert.Equal("conflict", result.Outcome);
                Assert.Contains("published in this environment", Assert.Single(result.Messages));
                Assert.Equal(2, result.TargetVersion);
                return;
            }
            Assert.Equal("updated", result.Outcome);
            Assert.Equal(3, result.TargetVersion);
            Assert.Equal("Changed", PublishedMessage(service, entry.Id));
        }

        [Fact]
        public void Same_name_other_id_same_rule_set_is_a_collision()
        {
            var billing = new Entity("mlc_ruleset", Guid.NewGuid()) { ["mlc_name"] = "Billing" };
            var entry = Source(extra: new[] { billing }, change: rows => rows[0]["mlc_ruleset"] = billing.ToEntityReference());
            var other = new Entity("mlc_rule", Guid.NewGuid()) { ["mlc_name"] = "Live", ["mlc_tablelogicalname"] = "account",
                ["statuscode"] = new OptionSetValue(1), ["mlc_ruleset"] = billing.ToEntityReference() };
            var context = Target(billing, other); var service = context.GetOrganizationService();

            var result = Import(context, entry);

            Assert.Equal("collision", result.Outcome);
            Assert.Contains("Billing", Assert.Single(result.Messages));
            Assert.Null(service.RetrieveMultiple(new QueryExpression("mlc_rule") { Criteria = { Conditions = {
                new ConditionExpression("mlc_ruleid", ConditionOperator.Equal, entry.Id) } } }).Entities.SingleOrDefault());

            // The same name in another rule set is a different rule.
            service.Update(new Entity("mlc_rule", other.Id) { ["mlc_ruleset"] = null });
            Assert.Equal("created", Import(context, entry).Outcome);
        }

        // A target where importing the returned entry collides with another rule named Live in Billing.
        private static TransactionalPluginContext Colliding(out TransportEntry entry, out Entity billing)
        {
            billing = new Entity("mlc_ruleset", Guid.NewGuid()) { ["mlc_name"] = "Billing" };
            entry = Source(); entry.RuleSet = "Billing";
            return Target(billing, new Entity("mlc_rule", Guid.NewGuid()) { ["mlc_name"] = "Live", ["mlc_tablelogicalname"] = "account",
                ["statuscode"] = new OptionSetValue(1), ["mlc_ruleset"] = billing.ToEntityReference() });
        }

        [Fact]
        public void Fail_on_refusal_throws_on_a_collision_and_writes_nothing()
        {
            var context = Colliding(out var entry, out var billing); var service = context.GetOrganizationService();

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, entry, failOnRefusal: true));

            Assert.Contains("Another rule named", error.Message);
            Assert.DoesNotContain(All(service, "mlc_rule"), rule => rule.Id == entry.Id);
            Assert.Null(service.Retrieve("mlc_ruleset", billing.Id, new ColumnSet(true)).GetAttributeValue<DateTime?>("mlc_lastimportedon"));
        }

        [Fact]
        public void Fail_on_refusal_throws_on_a_conflict_and_leaves_the_rule()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            RuleRevisionTests.Freeze(service, entry.Id, 2); // a publish made in the target carries no source hash

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, Changed(entry), failOnRefusal: true));

            Assert.Contains("was published in this environment, not imported", error.Message);
            Assert.Equal(2, Header(service, entry.Id).GetAttributeValue<int>("mlc_publishedversion"));
        }

        [Fact]
        public void Fail_on_refusal_does_not_affect_an_import_that_succeeds()
        {
            var entry = Source();
            var context = Target();

            Assert.Equal("created", Import(context, entry, failOnRefusal: true).Outcome);
            Assert.Equal("unchanged", Import(context, entry, failOnRefusal: true).Outcome);
        }

        [Fact]
        public void Fail_on_refusal_false_returns_the_outcome()
        {
            var context = Colliding(out var entry, out _);

            Assert.Equal("collision", Import(context, entry, failOnRefusal: false).Outcome);
        }

        [Fact]
        public void Rule_set_matches_trimmed_and_case_insensitive_and_is_created_when_missing()
        {
            var sourceSet = new Entity("mlc_ruleset", Guid.NewGuid()) { ["mlc_name"] = "Billing " };
            var entry = Source(extra: new[] { sourceSet }, change: rows => rows[0]["mlc_ruleset"] = sourceSet.ToEntityReference());
            var opsSet = new Entity("mlc_ruleset", Guid.NewGuid()) { ["mlc_name"] = "Ops" };
            var second = Source(name: "Second", extra: new[] { opsSet }, change: rows => rows[0]["mlc_ruleset"] = opsSet.ToEntityReference());
            var billing = new Entity("mlc_ruleset", Guid.NewGuid()) { ["mlc_name"] = "billing" };
            var context = Target(billing); var service = context.GetOrganizationService();

            Import(context, entry);
            Import(context, second);

            Assert.Equal(billing.Id, Header(service, entry.Id).GetAttributeValue<EntityReference>("mlc_ruleset").Id);
            var sets = All(service, "mlc_ruleset");
            Assert.Equal(2, sets.Count);
            var ops = sets.Single(set => set.Id != billing.Id);
            Assert.Equal("Ops", ops.GetAttributeValue<string>("mlc_name"));
            Assert.Equal(ops.Id, Header(service, second.Id).GetAttributeValue<EntityReference>("mlc_ruleset").Id);
        }

        [Fact]
        public void Rerun_after_a_failed_rule_reports_earlier_rules_unchanged()
        {
            var contact = Guid.NewGuid();
            var first = Source(name: "First");
            var second = Source(name: "Second", change: rows => {
                rows[2]["mlc_comparisoncolumn"] = "primarycontactid"; rows[2]["mlc_comparisonvalue"] = contact.ToString(); });
            var context = Target(); var service = context.GetOrganizationService();

            Assert.Equal("created", Import(context, first).Outcome);
            Assert.Throws<InvalidPluginExecutionException>(() => Import(context, second));
            service.Create(new Entity("contact", contact));

            Assert.Equal("unchanged", Import(context, first).Outcome);
            Assert.Equal("created", Import(context, second).Outcome);
        }

        [Fact]
        public void Newer_source_engine_is_refused_naming_both_versions()
        {
            var entry = Source(); entry.EngineVersion = "0.1.1.0";
            var context = Target(); var service = context.GetOrganizationService();

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, entry));

            Assert.Equal("This package was exported by engine 0.1.1.0; this environment runs 0.1.0.2. Upgrade the engine first.", error.Message);
            Assert.Empty(All(service, "mlc_rule"));
            entry.EngineVersion = "0.1.0.1";
            Assert.Equal("created", Import(context, entry).Outcome);
        }

        [Fact]
        public void Validation_failure_rolls_back_the_rule()
        {
            var entry = Source(rows => rows[2]["mlc_comparisoncolumn"] = "nosuchcolumn");
            var context = Target(); var service = context.GetOrganizationService();

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, entry));

            Assert.StartsWith("This rule can't be published until these problems are fixed:", error.Message);
            Assert.Empty(All(service, "mlc_rule"));
            Assert.Empty(All(service, PublicationSchema.Revision));
        }

        [Fact]
        public void Validate_only_throws_on_validation_failure()
        {
            var entry = Source(rows => rows[2]["mlc_comparisoncolumn"] = "nosuchcolumn");
            var context = Target();

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, entry, validateOnly: true));

            Assert.StartsWith("This rule can't be published until these problems are fixed:", error.Message);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void Missing_record_reference_is_refused(bool validateOnly)
        {
            var contact = Guid.NewGuid();
            var entry = Source(rows => { rows[2]["mlc_comparisoncolumn"] = "primarycontactid"; rows[2]["mlc_comparisonvalue"] = contact.ToString(); });
            var context = Target(); var service = context.GetOrganizationService();

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, entry, validateOnly: validateOnly));

            Assert.Equal($"Rule Live refers to contact record {contact}, which does not exist in this environment.", error.Message);
            Assert.Empty(All(service, "mlc_rule"));
        }

        [Fact]
        public void Record_reference_with_unknown_table_is_reported_and_import_continues()
        {
            var record = Guid.NewGuid();
            var entry = Source(rows => rows[3]["mlc_fieldmapping"] = "[{\"target\":\"description\",\"source\":\"literal\",\"value\":\"" + record + "\"}]");
            var context = Target();

            var result = Import(context, entry);

            Assert.Equal("created", result.Outcome);
            Assert.Equal($"Could not check record {record} in mlc_fieldmapping: its table is unknown.", Assert.Single(result.Messages));
        }

        // The entry's own record list and hash are not trusted: the server finds the record ids and hashes the definition.
        private static TransportEntry WithComparedRecord(TransportEntry entry, Guid record)
        {
            var edited = Copy(entry);
            edited.Definition.Rows.Single(row => row.Entity == "mlc_rulecondition").Attributes["mlc_comparisonvalue"] = SnapshotValue.From(record.ToString());
            return edited;
        }

        [Fact]
        public void Hand_edited_record_id_is_a_change_and_the_new_id_is_checked()
        {
            var first = Guid.NewGuid(); var second = Guid.NewGuid();
            var entry = Source(rows => { rows[2]["mlc_comparisoncolumn"] = "primarycontactid"; rows[2]["mlc_comparisonvalue"] = first.ToString(); });
            var context = Target(new Entity("contact", first)); var service = context.GetOrganizationService();
            Assert.Equal("created", Import(context, entry).Outcome);
            var edited = WithComparedRecord(entry, second); // Hash and RecordReferences still describe the original

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, edited));
            Assert.Equal($"Rule Live refers to contact record {second}, which does not exist in this environment.", error.Message);

            service.Create(new Entity("contact", second));
            var result = Import(context, edited);
            Assert.Equal("updated", result.Outcome);
            Assert.Equal(2, result.TargetVersion);
            Assert.Equal(edited.Definition.Hash(), All(service, PublicationSchema.Revision).Single(r => r.GetAttributeValue<int>("mlc_version") == 2)
                .GetAttributeValue<string>(PublicationSchema.SourceHash));
        }

        [Fact]
        public void Missing_record_is_refused_even_when_the_entry_lists_no_record_references()
        {
            var contact = Guid.NewGuid();
            var entry = Source(rows => { rows[2]["mlc_comparisoncolumn"] = "primarycontactid"; rows[2]["mlc_comparisonvalue"] = contact.ToString(); });
            entry.RecordReferences.Clear();
            var context = Target(); var service = context.GetOrganizationService();

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, entry));

            Assert.Equal($"Rule Live refers to contact record {contact}, which does not exist in this environment.", error.Message);
            Assert.Empty(All(service, "mlc_rule"));
        }

        [Fact]
        public void A_wrong_hash_field_is_ignored_and_a_matching_definition_is_unchanged()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            var wrong = Copy(entry); wrong.Hash = new string('0', 64);
            Import(context, wrong);

            Assert.Equal(entry.Definition.Hash(), Assert.Single(All(service, PublicationSchema.Revision)).GetAttributeValue<string>(PublicationSchema.SourceHash));
            Assert.Equal("unchanged", Import(context, wrong).Outcome);
            Assert.Equal("unchanged", Import(context, entry).Outcome);
            var claimsUnchanged = Changed(entry); claimsUnchanged.Hash = entry.Hash;
            Assert.Equal("updated", Import(context, claimsUnchanged).Outcome);
        }

        [Fact]
        public void Columns_a_capture_never_emits_are_not_written()
        {
            var entry = Source();
            var intruder = new EntityReference("systemuser", Guid.NewGuid());
            var rule = entry.Definition.Rows.Single(row => row.Entity == "mlc_rule").Attributes;
            rule["ownerid"] = SnapshotValue.From(intruder);
            rule[PublicationSchema.DraftOf] = SnapshotValue.From(new EntityReference("mlc_rule", Guid.NewGuid()));
            rule[PublicationSchema.PublishHash] = SnapshotValue.From("abc");
            var action = entry.Definition.Rows.Single(row => row.Entity == "mlc_ruleaction");
            action.Attributes["importsequencenumber"] = SnapshotValue.From(7);
            action.Attributes["mlc_ruleactionid"] = SnapshotValue.From(Guid.NewGuid());
            var context = Target(); var service = context.GetOrganizationService();

            Assert.Equal("created", Import(context, entry).Outcome);

            var header = Header(service, entry.Id);
            Assert.Equal(new EntityReference("systemuser", Caller), header.GetAttributeValue<EntityReference>("ownerid"));
            Assert.Null(header.GetAttributeValue<EntityReference>(PublicationSchema.DraftOf));
            Assert.Null(header.GetAttributeValue<string>(PublicationSchema.PublishHash));
            var stored = Assert.Single(All(service, "mlc_ruleaction"));
            Assert.False(stored.Contains("importsequencenumber"));
            // The dropped columns are not part of the definition, so the same entry again changes nothing.
            Assert.Equal("unchanged", Import(context, entry).Outcome);
        }

        [Theory]
        [InlineData("mlc_rulecondition", "mlc_conditiongroup")]
        [InlineData("mlc_rulecondition", "mlc_tableconfig")]
        [InlineData("mlc_ruleaction", "mlc_rule")]
        public void Lookup_to_configuration_outside_the_rule_is_refused(string rowEntity, string target)
        {
            var entry = Source();
            var row = entry.Definition.Rows.Single(r => r.Entity == rowEntity);
            var column = row.Attributes.First(a => a.Value.Kind == "reference" && a.Value.Entity == target).Key;
            row.Attributes[column] = SnapshotValue.From(new EntityReference(target, Guid.NewGuid()));
            var context = Target(); var service = context.GetOrganizationService();

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, entry, validateOnly: true));

            Assert.Equal("The rule package entry refers to configuration outside the rule.", error.Message);
            Assert.Throws<InvalidPluginExecutionException>(() => Import(context, entry));
            Assert.Empty(All(service, "mlc_rule"));
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void Creating_a_rule_needs_the_create_privilege_but_updating_one_does_not(bool validateOnly)
        {
            var entry = Source();
            var context = Target(false); var service = context.GetOrganizationService();

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, entry, validateOnly: validateOnly));

            Assert.Equal("Creating rules needs the Create privilege on Rule.", error.Message);
            Assert.Empty(All(service, "mlc_rule"));

            var granted = Target(); Import(granted, entry);
            granted.AddExecutionMock<RetrieveUserPrivilegeByPrivilegeNameRequest>(_ => new RetrieveUserPrivilegeByPrivilegeNameResponse {
                Results = new ParameterCollection { ["RolePrivileges"] = new RolePrivilege[0] } });
            Assert.Equal(validateOnly ? "wouldUpdate" : "updated", Import(granted, Changed(entry), validateOnly: validateOnly).Outcome);
        }

        // A data update that this environment still needs.
        private sealed class PendingUpdate : MLC.RulesEngine.Plugin.DataUpdates.IDataUpdate
        {
            public int Number => 3;
            public string Title => "Convert";
            public bool IsNeeded(IOrganizationService system) => true;
            public MLC.RulesEngine.Plugin.DataUpdates.DataUpdateStep RunStep(MLC.RulesEngine.Plugin.DataUpdates.DataUpdateContext context, string cursor, Func<bool> overBudget) =>
                new MLC.RulesEngine.Plugin.DataUpdates.DataUpdateStep(cursor, true, 0);
            public string Skip(string cursor, string item) => cursor;
        }

        [Fact]
        public void Validate_only_is_refused_while_a_data_update_is_pending()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            var request = new XrmFakedPluginExecutionContext { Stage = 30, MessageName = "mlc_ImportRule", InitiatingUserId = Caller };
            var options = new ImportOptions { SourceEnvironment = "https://source.crm.dynamics.com", ValidateOnly = true,
                Updates = new MLC.RulesEngine.Plugin.DataUpdates.IDataUpdate[] { new PendingUpdate() } };

            var error = Assert.Throws<InvalidPluginExecutionException>(() => RuleImport.Run(request, service, entry, options));

            Assert.Equal(MLC.RulesEngine.Plugin.DataUpdates.DataUpdateGate.PublishRefusal(3), error.Message);
            options.Updates = new MLC.RulesEngine.Plugin.DataUpdates.IDataUpdate[0];
            Assert.Equal("wouldCreate", RuleImport.Run(request, service, entry, options).Outcome);
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void Rule_unpublished_in_the_target_is_a_conflict_unless_overwrite(bool overwrite)
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            service.Update(new Entity("mlc_rule", entry.Id) { ["statuscode"] = new OptionSetValue(1) }); // unpublished; the pointer stays

            var result = Import(context, entry, overwrite: overwrite);

            if (!overwrite)
            {
                Assert.Equal("conflict", result.Outcome);
                Assert.Equal("Live was unpublished in this environment.", Assert.Single(result.Messages));
                Assert.Equal(1, Header(service, entry.Id).GetAttributeValue<OptionSetValue>("statuscode").Value);
                Assert.Single(All(service, PublicationSchema.Revision));
                return;
            }
            Assert.Equal("updated", result.Outcome);
            Assert.Equal(2, result.TargetVersion);
            Assert.Equal(Published, Header(service, entry.Id).GetAttributeValue<OptionSetValue>("statuscode").Value);
            Assert.Null(RuleDrafts.Find(service, entry.Id));
        }

        [Fact]
        public void Validate_only_writes_nothing_and_reports_would_create()
        {
            var set = new Entity("mlc_ruleset", Guid.NewGuid()) { ["mlc_name"] = "Billing" };
            var id = Guid.NewGuid();
            var schedule = new Entity("mlc_ruleschedule", Guid.NewGuid()) { ["mlc_rule"] = new EntityReference("mlc_rule", id), ["mlc_on"] = true,
                ["mlc_pattern"] = new OptionSetValue(1), ["mlc_every"] = 1 };
            var entry = Source(id: id, extra: new[] { set, schedule }, change: rows => rows[0]["mlc_ruleset"] = set.ToEntityReference());
            var context = Target(); var service = context.GetOrganizationService();

            var result = Import(context, entry, validateOnly: true);

            Assert.Equal("wouldCreate", result.Outcome);
            Assert.Null(result.TargetVersion);
            Assert.Empty(All(service, "mlc_rule"));
            Assert.Empty(All(service, "mlc_ruleset"));
            Assert.Empty(All(service, "mlc_ruleschedule"));
            Assert.Empty(All(service, PublicationSchema.Revision));

            Import(context, entry);
            var again = Import(context, Changed(entry), validateOnly: true);
            Assert.Equal("wouldUpdate", again.Outcome);
            Assert.Equal(1, again.TargetVersion);
            Assert.Single(All(service, PublicationSchema.Revision));
            Assert.Equal("Live", PublishedMessage(service, entry.Id));
        }

        [Fact]
        public void Revision_carries_source_environment_version_and_hash()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();

            Import(context, entry);

            var revision = Assert.Single(All(service, PublicationSchema.Revision));
            Assert.Equal("https://source.crm.dynamics.com", revision.GetAttributeValue<string>(PublicationSchema.SourceEnvironment));
            Assert.Equal(4, revision.GetAttributeValue<int>(PublicationSchema.SourceVersion));
            Assert.Equal(entry.Hash, revision.GetAttributeValue<string>(PublicationSchema.SourceHash));
            Assert.Equal(entry.Definition.Hash(), revision.GetAttributeValue<string>(PublicationSchema.SourceHash));
            Assert.Equal(1, revision.GetAttributeValue<int>("mlc_version"));
        }

        [Fact]
        public void Schedule_definition_is_created_updated_and_removed()
        {
            var id = Guid.NewGuid();
            var schedule = new Entity("mlc_ruleschedule", Guid.NewGuid()) { ["mlc_rule"] = new EntityReference("mlc_rule", id), ["mlc_on"] = true,
                ["mlc_pattern"] = new OptionSetValue(4), ["mlc_timeofday"] = "06:30",
                ["mlc_daysofweek"] = new OptionSetValueCollection(new List<OptionSetValue> { new OptionSetValue(1), new OptionSetValue(5) }),
                ["mlc_nextrunon"] = new DateTime(2026, 10, 20, 6, 30, 0) };
            var entry = Source(id: id, extra: new[] { schedule });
            var context = Target(); var service = context.GetOrganizationService();

            Import(context, entry);
            var created = Assert.Single(All(service, "mlc_ruleschedule"));
            Assert.Equal(id, created.GetAttributeValue<EntityReference>("mlc_rule").Id);
            Assert.True(created.GetAttributeValue<bool>("mlc_on"));
            Assert.Equal(4, created.GetAttributeValue<OptionSetValue>("mlc_pattern").Value);
            Assert.Equal("06:30", created.GetAttributeValue<string>("mlc_timeofday"));
            Assert.Equal(new[] { 1, 5 }, created.GetAttributeValue<OptionSetValueCollection>("mlc_daysofweek").Select(day => day.Value).OrderBy(day => day));
            Assert.False(created.Contains("mlc_nextrunon"));

            var next = Changed(entry); next.Schedule.On = false; next.Schedule.TimeOfDay = "07:00"; next.Schedule.DaysOfWeek = "2";
            Import(context, next);
            var updated = Assert.Single(All(service, "mlc_ruleschedule"));
            Assert.Equal(created.Id, updated.Id);
            Assert.False(updated.GetAttributeValue<bool>("mlc_on"));
            Assert.Equal("07:00", updated.GetAttributeValue<string>("mlc_timeofday"));
            Assert.Equal(new[] { 2 }, updated.GetAttributeValue<OptionSetValueCollection>("mlc_daysofweek").Select(day => day.Value));

            var last = Changed(next, "Third"); last.Schedule = null;
            Import(context, last);
            Assert.Empty(All(service, "mlc_ruleschedule"));
        }

        private static TransportEntry Copy(TransportEntry entry) => TransportEntry.Parse(entry.Serialize());

        private static Entity WeeklySchedule(Guid ruleId) => new Entity("mlc_ruleschedule", Guid.NewGuid()) {
            ["mlc_rule"] = new EntityReference("mlc_rule", ruleId), ["mlc_on"] = true, ["mlc_pattern"] = new OptionSetValue(4), ["mlc_timeofday"] = "06:30",
            ["mlc_daysofweek"] = new OptionSetValueCollection(new List<OptionSetValue> { new OptionSetValue(1) }) };

        [Fact]
        public void Rule_set_only_change_updates_without_a_new_revision_and_a_rerun_is_unchanged()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            var moved = Copy(entry); moved.RuleSet = "Billing";

            var result = Import(context, moved);

            Assert.Equal("updated", result.Outcome);
            Assert.Equal("Definition unchanged; rule set updated.", Assert.Single(result.Messages));
            Assert.Equal(1, result.TargetVersion);
            Assert.Single(All(service, PublicationSchema.Revision));
            var set = Assert.Single(All(service, "mlc_ruleset"));
            Assert.Equal(set.Id, Header(service, entry.Id).GetAttributeValue<EntityReference>("mlc_ruleset").Id);
            Assert.Equal("unchanged", Import(context, moved).Outcome);

            var removed = Copy(entry);
            Assert.Equal("updated", Import(context, removed).Outcome);
            Assert.Null(Header(service, entry.Id).GetAttributeValue<EntityReference>("mlc_ruleset"));
        }

        [Fact]
        public void Schedule_switched_off_in_source_switches_off_the_target_schedule()
        {
            var id = Guid.NewGuid();
            var entry = Source(id: id, extra: new[] { WeeklySchedule(id) });
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            var off = Copy(entry); off.Schedule.On = false;

            var result = Import(context, off);

            Assert.Equal("updated", result.Outcome);
            Assert.Equal("Definition unchanged; schedule updated.", Assert.Single(result.Messages));
            Assert.Single(All(service, PublicationSchema.Revision));
            Assert.False(Assert.Single(All(service, "mlc_ruleschedule")).GetAttributeValue<bool>("mlc_on"));
            Assert.Equal("unchanged", Import(context, off).Outcome);
        }

        [Fact]
        public void Validate_only_reports_would_update_for_rule_set_and_schedule_changes_and_writes_nothing()
        {
            var id = Guid.NewGuid();
            var entry = Source(id: id, extra: new[] { WeeklySchedule(id) });
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            var changed = Copy(entry); changed.RuleSet = "Billing"; changed.Schedule.TimeOfDay = "08:00";

            var result = Import(context, changed, validateOnly: true);

            Assert.Equal("wouldUpdate", result.Outcome);
            Assert.Equal("Definition unchanged; rule set and schedule updated.", Assert.Single(result.Messages));
            Assert.Empty(All(service, "mlc_ruleset"));
            Assert.Null(Header(service, entry.Id).GetAttributeValue<EntityReference>("mlc_ruleset"));
            Assert.Equal("06:30", Assert.Single(All(service, "mlc_ruleschedule")).GetAttributeValue<string>("mlc_timeofday"));
        }

        private static void AssertStamped(Entity set, DateTime start, DateTime end)
        {
            Assert.Equal("https://source.crm.dynamics.com", set.GetAttributeValue<string>("mlc_lastimportedfrom"));
            var on = set.GetAttributeValue<DateTime>("mlc_lastimportedon");
            Assert.InRange(on, start, end);
            Assert.Equal(DateTimeKind.Utc, on.Kind);
        }

        private static Entity OnlySet(IOrganizationService service) => Assert.Single(All(service, "mlc_ruleset"));

        [Fact]
        public void Created_updated_and_unchanged_imports_stamp_the_rule_set()
        {
            var entry = Source(); entry.RuleSet = "Billing";
            var context = Target(); var service = context.GetOrganizationService();

            var start = DateTime.UtcNow;
            Assert.Equal("created", Import(context, entry).Outcome);
            AssertStamped(OnlySet(service), start, DateTime.UtcNow);

            var next = Changed(entry);
            start = DateTime.UtcNow;
            Assert.Equal("updated", Import(context, next).Outcome);
            AssertStamped(OnlySet(service), start, DateTime.UtcNow);

            var moved = Copy(next); moved.RuleSet = "Ops";
            start = DateTime.UtcNow;
            Assert.Equal("updated", Import(context, moved).Outcome);
            var ops = All(service, "mlc_ruleset").Single(set => set.GetAttributeValue<string>("mlc_name") == "Ops");
            AssertStamped(ops, start, DateTime.UtcNow);
        }

        [Fact]
        public void Unchanged_import_with_nothing_else_to_change_still_stamps()
        {
            var entry = Source(); entry.RuleSet = "Billing";
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            service.Update(new Entity("mlc_ruleset", OnlySet(service).Id) { ["mlc_lastimportedfrom"] = "old", ["mlc_lastimportedon"] = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc) });

            var start = DateTime.UtcNow;
            var result = Import(context, entry);

            Assert.Equal("unchanged", result.Outcome);
            Assert.Empty(result.Messages);
            AssertStamped(OnlySet(service), start, DateTime.UtcNow);
        }

        [Fact]
        public void Dry_run_conflict_and_collision_never_stamp()
        {
            var entry = Source(); entry.RuleSet = "Billing";
            var billing = new Entity("mlc_ruleset", Guid.NewGuid()) { ["mlc_name"] = "Billing" };
            var context = Target(billing); var service = context.GetOrganizationService();

            Assert.Equal("wouldCreate", Import(context, entry, validateOnly: true).Outcome);
            Assert.Null(OnlySet(service).GetAttributeValue<string>("mlc_lastimportedfrom"));

            Import(context, entry);
            service.Update(new Entity("mlc_ruleset", billing.Id) { ["mlc_lastimportedfrom"] = null, ["mlc_lastimportedon"] = null });
            var changed = Changed(entry);
            Assert.Equal("wouldUpdate", Import(context, changed, validateOnly: true).Outcome);
            Assert.Equal("unchanged", Import(context, entry, validateOnly: true).Outcome);
            var moved = Copy(entry); moved.RuleSet = "Ops";
            Assert.Equal("wouldUpdate", Import(context, moved, validateOnly: true).Outcome);

            var header = Header(service, entry.Id);
            service.Update(new Entity("mlc_rule", header.Id) { ["statecode"] = new OptionSetValue(1), ["statuscode"] = new OptionSetValue(2) });
            Assert.Equal("conflict", Import(context, entry).Outcome);
            service.Update(new Entity("mlc_rule", header.Id) { ["statecode"] = new OptionSetValue(0), ["statuscode"] = new OptionSetValue(Published) });

            var rival = Source(name: "Live"); rival.RuleSet = "Billing";
            Assert.Equal("collision", Import(context, rival).Outcome);

            Assert.Equal(1, All(service, "mlc_ruleset").Count(set => set.GetAttributeValue<string>("mlc_name") == "Billing"));
            Assert.DoesNotContain(All(service, "mlc_ruleset"), set => set.Contains("mlc_lastimportedon") && set["mlc_lastimportedon"] != null);
            Assert.DoesNotContain(All(service, "mlc_ruleset"), set => set.Contains("mlc_lastimportedfrom") && set["mlc_lastimportedfrom"] != null);
        }

        [Fact]
        public void An_entry_without_a_rule_set_stamps_nothing()
        {
            var other = new Entity("mlc_ruleset", Guid.NewGuid()) { ["mlc_name"] = "Billing" };
            var entry = Source();
            var context = Target(other); var service = context.GetOrganizationService();

            Assert.Equal("created", Import(context, entry).Outcome);
            Assert.Equal("unchanged", Import(context, entry).Outcome);

            Assert.Null(OnlySet(service).GetAttributeValue<string>("mlc_lastimportedfrom"));
            Assert.Null(OnlySet(service).GetAttributeValue<DateTime?>("mlc_lastimportedon"));
        }

        [Theory]
        [InlineData(false)]
        [InlineData(true)]
        public void Archived_rule_is_a_conflict_unless_overwrite(bool overwrite)
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            service.Update(new Entity("mlc_rule", entry.Id) { ["statecode"] = new OptionSetValue(1), ["statuscode"] = new OptionSetValue(2) });

            var result = Import(context, entry, overwrite: overwrite);

            if (!overwrite)
            {
                Assert.Equal("conflict", result.Outcome);
                Assert.Equal("Live was archived in this environment.", Assert.Single(result.Messages));
                Assert.Equal(2, Header(service, entry.Id).GetAttributeValue<OptionSetValue>("statuscode").Value);
                Assert.Single(All(service, PublicationSchema.Revision));
                return;
            }
            Assert.Equal("updated", result.Outcome);
            Assert.Equal(2, result.TargetVersion);
            Assert.Equal(Published, Header(service, entry.Id).GetAttributeValue<OptionSetValue>("statuscode").Value);
            Assert.Equal(0, Header(service, entry.Id).GetAttributeValue<OptionSetValue>("statecode")?.Value);
            Assert.Null(RuleDrafts.Find(service, entry.Id));
        }

        [Fact]
        public void Rule_never_published_in_the_target_is_a_conflict()
        {
            var entry = Source();
            var local = new Entity("mlc_rule", entry.Id) { ["mlc_name"] = "Live", ["mlc_tablelogicalname"] = "account", ["statuscode"] = new OptionSetValue(1) };
            var context = Target(local);

            var result = Import(context, entry);

            Assert.Equal("conflict", result.Outcome);
            Assert.Equal("Live exists in this environment but was never published or imported.", Assert.Single(result.Messages));
            Assert.Null(result.TargetVersion);
        }

        [Fact]
        public void Changed_business_table_is_refused()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            service.Update(new Entity("mlc_rule", entry.Id) { ["mlc_tablelogicalname"] = "contact" });

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Import(context, Changed(entry)));

            Assert.Equal("Rule Live runs on contact in this environment and on account in the package. A rule's business table cannot be changed.", error.Message);
            Assert.Single(All(service, PublicationSchema.Revision));
            Assert.Null(RuleDrafts.Find(service, entry.Id));
        }

        // A new source version that runs On demand for all records in a named time zone.
        private static TransportEntry Schedulable(TransportEntry entry)
        {
            var next = Changed(entry);
            var rule = next.Definition.Rows.Single(row => row.Entity == "mlc_rule").Attributes;
            rule["mlc_triggers"] = SnapshotValue.From(new OptionSetValueCollection(new List<OptionSetValue> { new OptionSetValue(3) }));
            rule["mlc_ondemandscope"] = SnapshotValue.From(new OptionSetValue(2));
            rule["mlc_evaluationtimezone"] = SnapshotValue.From("Pacific Standard Time");
            next.Hash = next.Definition.Hash();
            return next;
        }

        [Fact]
        public void Update_writes_the_published_scalar_columns_onto_the_original_header()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            var root = Header(service, entry.Id).GetAttributeValue<EntityReference>("mlc_roottableconfig");
            var next = Schedulable(entry);

            Assert.Equal("updated", Import(context, next).Outcome);

            var header = Header(service, entry.Id);
            Assert.Equal(new[] { 3 }, header.GetAttributeValue<OptionSetValueCollection>("mlc_triggers").Select(trigger => trigger.Value));
            Assert.Equal(2, header.GetAttributeValue<OptionSetValue>("mlc_ondemandscope").Value);
            Assert.Equal("Pacific Standard Time", header.GetAttributeValue<string>("mlc_evaluationtimezone"));
            var published = next.Definition.Rows.Single(row => row.Entity == "mlc_rule").ToSdk();
            foreach (var attribute in published.Attributes.Where(a => a.Key.StartsWith("mlc_") && !(a.Value is EntityReference)))
                Assert.Equal(SnapshotValue.From(attribute.Value).Value, SnapshotValue.From(header[attribute.Key]).Value);
            // The root still names the original's own model, not the deleted draft's copy.
            Assert.Equal(root, header.GetAttributeValue<EntityReference>("mlc_roottableconfig"));
            Assert.NotNull(service.Retrieve("mlc_tableconfig", root.Id, new ColumnSet(false)));
        }

        [Fact]
        public void A_schedule_added_after_an_update_that_made_the_rule_schedulable_is_accepted()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            var next = Schedulable(entry);
            Import(context, next);
            var withSchedule = Copy(next);
            withSchedule.Schedule = new TransportSchedule { On = true, Pattern = 4, TimeOfDay = "06:30", DaysOfWeek = "1" };

            Assert.Equal("updated", Import(context, withSchedule).Outcome);

            // The schedule plug-in (not run by the fake on writes) accepts it against the original header alone.
            var row = Assert.Single(All(service, "mlc_ruleschedule"));
            var target = new Entity("mlc_ruleschedule") { ["mlc_rule"] = row["mlc_rule"], ["mlc_on"] = true, ["mlc_pattern"] = row["mlc_pattern"],
                ["mlc_timeofday"] = row["mlc_timeofday"], ["mlc_daysofweek"] = row["mlc_daysofweek"] };
            service.Delete(row.LogicalName, row.Id);
            Assert.Null(RuleDrafts.Find(service, entry.Id));
            context.ExecuteTransactional<RuleSchedulePlugin>(new XrmFakedPluginExecutionContext { MessageName = "Create", Stage = 20,
                PrimaryEntityName = "mlc_ruleschedule", InputParameters = new ParameterCollection { { "Target", target } } });
            Assert.NotNull(target.GetAttributeValue<DateTime?>("mlc_nextrunon"));
        }

        [Fact]
        public void Owner_team_owns_new_rows_when_given()
        {
            var entry = Source();
            var team = new Entity("team", Guid.NewGuid());
            var context = Target(team); var service = context.GetOrganizationService();

            Import(context, entry, team: team.Id);

            var owner = new EntityReference("team", team.Id);
            Assert.Equal(owner, Header(service, entry.Id).GetAttributeValue<EntityReference>("ownerid"));
            var graph = RuleSnapshot.Capture(service, entry.Id);
            foreach (var row in graph.Rows.Where(row => row.Entity != "mlc_rule"))
                Assert.Equal(owner, service.Retrieve(row.Entity, row.Id, new ColumnSet("ownerid")).GetAttributeValue<EntityReference>("ownerid"));
        }

        private static ArchiveResult Archive(TransactionalPluginContext context, Guid ruleId)
        {
            var request = new XrmFakedPluginExecutionContext { Stage = 30, MessageName = "mlc_ArchiveRule", InitiatingUserId = Caller,
                InputParameters = new ParameterCollection { { "RuleId", ruleId.ToString() } }, OutputParameters = new ParameterCollection() };
            context.ExecuteTransactional<RuleTransportApi>(request);
            using (var stream = new MemoryStream(Encoding.UTF8.GetBytes((string)request.OutputParameters["Result"])))
                return (ArchiveResult)new DataContractJsonSerializer(typeof(ArchiveResult)).ReadObject(stream);
        }

        private static int RulesFor(IOrganizationService service, string table) =>
            MLC.RulesEngine.Core.Engine.RuleBuckets.Load(service, table, MLC.RulesEngine.Core.Models.RuleTrigger.OnDemand,
                MLC.RulesEngine.Core.Models.RuleChannel.Standard, new MLC.RulesEngine.Core.Diagnostics.RunDiagnostics(),
                new XrmFakedTracingService()).Sum(bucket => bucket.Rules.Count);

        [Fact]
        public void Archive_sets_status_2_and_rule_no_longer_runs()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            Assert.Equal(1, RulesFor(service, "account"));

            var result = Archive(context, entry.Id);

            Assert.Equal("archived", result.Outcome);
            Assert.Equal(entry.Id, result.RuleId);
            Assert.Equal("Live", result.Name);
            Assert.Equal(2, Header(service, entry.Id).GetAttributeValue<OptionSetValue>("statuscode").Value);
            // Archived belongs to the inactive state; Dataverse refuses the status without it.
            Assert.Equal(1, Header(service, entry.Id).GetAttributeValue<OptionSetValue>("statecode")?.Value);
            Assert.Equal(0, RulesFor(service, "account"));
        }

        [Fact]
        public void Archive_is_idempotent()
        {
            var entry = Source();
            var context = Target(); var service = context.GetOrganizationService();
            Import(context, entry);
            Archive(context, entry.Id);

            var result = Archive(context, entry.Id);

            Assert.Equal("alreadyArchived", result.Outcome);
            Assert.Equal(2, Header(service, entry.Id).GetAttributeValue<OptionSetValue>("statuscode").Value);
        }

        [Fact]
        public void Archive_refuses_a_working_draft()
        {
            var entry = Source();
            var context = Target();
            Import(context, entry);
            var draft = OpenDraft(context, entry.Id);

            var error = Assert.Throws<InvalidPluginExecutionException>(() => Archive(context, draft));

            Assert.Contains("working draft", error.Message);
        }
    }
}
