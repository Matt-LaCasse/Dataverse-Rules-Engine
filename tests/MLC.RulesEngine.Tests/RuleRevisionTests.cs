using System;
using System.Collections.Generic;
using System.Linq;
using MLC.RulesEngine.Core.Engine;
using MLC.RulesEngine.Core.Execution;
using MLC.RulesEngine.Core.Loaders;
using MLC.RulesEngine.Core.Models;
using MLC.RulesEngine.Core.Publication;
using MLC.RulesEngine.Plugin;
using MLC.RulesEngine.Plugin.Publication;
using MLC.RulesEngine.Plugin.Registration;
using FakeXrmEasy;
using FakeItEasy;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Metadata;
using Microsoft.Xrm.Sdk.Query;
using Microsoft.Xrm.Sdk.Messages;
using Microsoft.Crm.Sdk.Messages;
using Xunit;

namespace MLC.RulesEngine.Tests
{
    public partial class RuleRevisionTests
    {
        private static readonly Guid Model = Guid.NewGuid();
        private static Entity RefRow(string entity, Guid id, string parentField, string parentEntity, Guid parent) =>
            new Entity(entity, id) { [parentField] = new EntityReference(parentEntity, parent) };

        internal static List<Entity> Rule(Guid id, string name = "Live")
        {
            var group = RefRow("mlc_conditiongroup", Guid.NewGuid(), "mlc_rule", "mlc_rule", id);
            group["mlc_name"] = "Outcome"; group["mlc_logicaloperator"] = new OptionSetValue(1); group["mlc_isexecutioncondition"] = false;
            var condition = RefRow("mlc_rulecondition", Guid.NewGuid(), "mlc_conditiongroup", group.LogicalName, group.Id);
            condition["mlc_tableconfig"] = new EntityReference("mlc_tableconfig", Model);
            condition["mlc_conditiontype"] = new OptionSetValue(1); condition["mlc_comparisoncolumn"] = "name";
            condition["mlc_comparisonoperator"] = new OptionSetValue(1); condition["mlc_comparisonvalue"] = "Valid";
            var action = RefRow("mlc_ruleaction", Guid.NewGuid(), "mlc_rule", "mlc_rule", id);
            action["mlc_actiontype"] = new OptionSetValue(4);
            action["mlc_message"] = name; action["mlc_order"] = 1; action["mlc_isactive"] = true;
            var header = new Entity("mlc_rule", id) { ["mlc_name"] = name, ["mlc_tablelogicalname"] = "account",
                ["statuscode"] = new OptionSetValue(753840000), ["mlc_roottableconfig"] = new EntityReference("mlc_tableconfig", Model),
                ["mlc_triggers"] = new OptionSetValueCollection(new List<OptionSetValue> { new OptionSetValue(2), new OptionSetValue(3), new OptionSetValue(4) }) };
            // Block when the rule's one outcome is false. The tree rows follow the first four.
            return new List<Entity> { header, group, condition, action, ActionTreeRows.AnyFalse(action.Id, group.Id) };
        }

        internal static TransactionalPluginContext Context(params List<Entity>[] rules)
        {
            var context = new TransactionalPluginContext();
            var rows = rules.SelectMany(r => r).ToList();
            rows.Add(new Entity("mlc_tableconfig", Model) { ["mlc_name"] = "Shared root", ["mlc_tablelogicalname"] = "account", ["mlc_tableconfigtype"] = new OptionSetValue(1) });
            rows.Add(new Entity(PublicationSchema.Lock, PublicationSchema.LockId));
            context.Initialize(rows);
            var metadata = new EntityMetadata { LogicalName = "account" };
            typeof(EntityMetadata).GetProperty("Attributes").SetValue(metadata, new AttributeMetadata[] { new StringAttributeMetadata { LogicalName = "name" } });
            var configMetadata = PublicationSchema.ConfigTables.Concat(new[] { PublicationSchema.Revision }).Select((table, index) => {
                var entity = new EntityMetadata { LogicalName = table };
                typeof(EntityMetadata).GetProperty("ObjectTypeCode").SetValue(entity, (int?)(10000 + index));
                return entity;
            });
            context.InitializeMetadata(new[] { metadata });
            var byName = configMetadata.Concat(new[] { metadata }).ToDictionary(entity => entity.LogicalName);
            context.AddExecutionMock<RetrieveEntityRequest>(request => new RetrieveEntityResponse {
                Results = new ParameterCollection { ["EntityMetadata"] = byName[((RetrieveEntityRequest)request).LogicalName] } });
            return context;
        }

        internal static Entity Freeze(IOrganizationService service, Guid rule, int version = 1)
        {
            var revision = PublicationCoordinator.Store(service, RuleSnapshot.Capture(service, rule), version, Guid.NewGuid());
            service.Update(new Entity("mlc_rule", rule) { [PublicationSchema.Pointer] = revision.ToEntityReference(), [PublicationSchema.Number] = version });
            return revision;
        }
        private static RuleSnapshot Read(IOrganizationService service, Guid rule) =>
            PublishedRules.Read(service, service.Retrieve("mlc_rule", rule, new ColumnSet(true)));
        private static RuleEvaluationOutcome Run(IOrganizationService service) => new RulesEngineRunner().Run(service, service, "account",
            new List<RootInput> { new RootInput { Overlay = new Entity("account", Guid.NewGuid()) { ["name"] = "Invalid" } } },
            RuleTrigger.OnDemand, RuleChannel.Standard, 1033, RootBuildMode.UseTarget, new XrmFakedTracingService());

        [Fact]
        public void Draft_changes_do_not_change_runtime_or_registration()
        {
            var id = Guid.NewGuid(); var rows = Rule(id); var context = Context(rows); var service = context.GetOrganizationService();
            Freeze(service, id);
            service.Update(new Entity("mlc_rule", id) { ["mlc_triggers"] = new OptionSetValueCollection(), ["mlc_effectivefrom"] = DateTime.UtcNow.AddYears(1), ["mlc_evaluationcontext"] = new OptionSetValue(2) });
            service.Update(new Entity("mlc_ruleaction", rows[3].Id) { ["mlc_isactive"] = false, ["mlc_message"] = "Draft" });
            service.Update(new Entity("mlc_rulecondition", rows[2].Id) { ["mlc_comparisonvalue"] = "Invalid" });
            var result = Run(service);
            Assert.False(result.IsValid);
            Assert.Equal("Live", result.Records.Single().FiredActions.Single().Message);
            var analysis = new TableRuleAnalyzer(service).Analyze("account", null).Single();
            Assert.True(analysis.HasServerAction); Assert.True(analysis.OnUpdate);
        }

        [Fact]
        public void Forms_read_the_same_frozen_actions_and_conditions()
        {
            var id = Guid.NewGuid(); var rows = Rule(id); var context = Context(rows); var service = context.GetOrganizationService();
            Freeze(service, id);
            service.Update(new Entity("mlc_ruleaction", rows[3].Id) { ["mlc_message"] = "Draft only" });
            var request = new XrmFakedPluginExecutionContext { MessageName = "mlc_ReadRules", Stage = 30,
                InputParameters = new ParameterCollection { { "TableName", "account" } }, OutputParameters = new ParameterCollection() };
            context.ExecutePluginWith<ReadRulesApi>(request);
            var json = (string)request.OutputParameters["Rules"];
            Assert.Contains("Live", json); Assert.DoesNotContain("Draft only", json); Assert.Contains("Valid", json);
        }

        [Fact]
        public void Shared_model_revisions_coexist_when_only_one_rule_is_republished()
        {
            var first = Guid.NewGuid(); var second = Guid.NewGuid(); var context = Context(Rule(first, "One"), Rule(second, "Two"));
            var service = context.GetOrganizationService(); Freeze(service, first); Freeze(service, second);
            service.Update(new Entity("mlc_tableconfig", Model) { ["mlc_name"] = "Changed shared model" });
            Freeze(service, first, 2);
            var a = new SnapshotService(service, Read(service, first)).Retrieve("mlc_tableconfig", Model, new ColumnSet(true));
            var b = new SnapshotService(service, Read(service, second)).Retrieve("mlc_tableconfig", Model, new ColumnSet(true));
            Assert.Equal("Changed shared model", a.GetAttributeValue<string>("mlc_name"));
            Assert.Equal("Shared root", b.GetAttributeValue<string>("mlc_name"));
            Assert.Equal(2, Run(service).Records.Single().FiredActions.Count);
        }

        [Fact]
        public void Different_published_link_fields_on_the_same_node_produce_independent_results()
        {
            var first = Guid.NewGuid(); var second = Guid.NewGuid(); var child = Guid.NewGuid();
            var a = Rule(first, "New link"); var b = Rule(second, "Old link");
            foreach (var rows in new[] { a, b }) {
                rows[2]["mlc_tableconfig"] = new EntityReference("mlc_tableconfig", child);
                rows[2]["mlc_conditiontype"] = new OptionSetValue(2); rows[2]["mlc_minexpectedrows"] = 1;
            }
            a.Add(new Entity("mlc_tableconfig", child) { ["mlc_tablelogicalname"] = "contact", ["mlc_tableconfigtype"] = new OptionSetValue(3),
                ["mlc_parenttable"] = new EntityReference("mlc_tableconfig", Model), ["mlc_childlinkfield"] = "parentcustomerid" });
            var account = Guid.NewGuid();
            a.Add(new Entity("contact", Guid.NewGuid()) { ["parentcustomerid"] = new EntityReference("account", account) });
            var context = Context(a, b); var service = context.GetOrganizationService(); Freeze(service, first); Freeze(service, second);
            service.Update(new Entity("mlc_tableconfig", child) { ["mlc_childlinkfield"] = "alternateparentid" });
            Freeze(service, first, 2);
            var outcome = new RulesEngineRunner().Run(service, service, "account",
                new List<RootInput> { new RootInput { Id = account, Overlay = new Entity("account", account) } },
                RuleTrigger.OnDemand, RuleChannel.Standard, 1033, RootBuildMode.UseTarget, new XrmFakedTracingService());
            var action = Assert.Single(outcome.Records.Single().FiredActions);
            Assert.Equal(first, action.RuleId);
        }

        [Fact]
        public void Snapshot_roundtrips_translations_nested_filters_and_exact_schedule()
        {
            var id = Guid.NewGuid(); var rows = Rule(id);
            var message = RefRow("mlc_localizedmessage", Guid.NewGuid(), "mlc_ruleaction", "mlc_ruleaction", rows[3].Id);
            message["mlc_languagecode"] = 1036; message["mlc_message"] = "Français"; rows.Add(message);
            var filter = RefRow("mlc_nodefiltergroup", Guid.NewGuid(), "mlc_rulecondition", "mlc_rulecondition", rows[2].Id);
            filter["mlc_logicaloperator"] = new OptionSetValue(1); rows.Add(filter);
            var child = RefRow("mlc_nodefiltergroup", Guid.NewGuid(), "mlc_parentfiltergroup", "mlc_nodefiltergroup", filter.Id);
            child["mlc_logicaloperator"] = new OptionSetValue(2); rows.Add(child);
            var time = new DateTime(2026, 9, 30, 23, 59, 42, 125, DateTimeKind.Utc); rows[0]["mlc_effectiveto"] = time;
            var context = Context(rows); var service = context.GetOrganizationService();
            var snapshot = RuleSnapshot.Capture(service, id); var parsed = RuleSnapshot.Parse(snapshot.Serialize(), id);
            Assert.Equal(snapshot.Hash(), parsed.Hash());
            var frozen = new SnapshotService(service, parsed);
            Assert.Equal("Français", new RuleActionLoader(frozen).LoadActionsByRule(new[] { id })[id].Single().LocalizedMessages[1036]);
            Assert.Equal(time, frozen.Retrieve("mlc_rule", id, new ColumnSet(true)).GetAttributeValue<DateTime>("mlc_effectiveto"));
            Assert.Contains(parsed.Rows, r => r.Id == child.Id);
        }

        [Fact]
        public void Corrupt_revision_never_falls_back_to_the_draft()
        {
            var id = Guid.NewGuid(); var context = Context(Rule(id)); var service = context.GetOrganizationService(); var revision = Freeze(service, id);
            service.Update(new Entity(PublicationSchema.Revision, revision.Id) { ["mlc_definition"] = "{}" });
            Assert.Throws<InvalidPluginExecutionException>(() => Run(service));
        }

        [Fact]
        public void Revision_and_pointer_access_is_left_to_platform_permissions()
        {
            var id = Guid.NewGuid(); var context = Context(Rule(id));
            foreach (var target in new[] { new Entity(PublicationSchema.Revision, Guid.NewGuid()), new Entity("mlc_rule", id) { [PublicationSchema.Pointer] = new EntityReference(PublicationSchema.Revision, Guid.NewGuid()) } })
            {
                var request = new XrmFakedPluginExecutionContext { Stage = 20, MessageName = "Update", PrimaryEntityName = target.LogicalName,
                    InputParameters = new ParameterCollection { { "Target", target } } };
                context.ExecuteTransactional<RuleRevisionGuardPlugin>(request);
            }
        }

        [Fact]
        public void Guard_rejects_creating_an_already_published_rule()
        {
            var context = Context();
            var target = Rule(Guid.NewGuid())[0];
            var request = new XrmFakedPluginExecutionContext { Stage = 20, MessageName = "Create", PrimaryEntityName = "mlc_rule",
                InputParameters = new ParameterCollection { { "Target", target } } };
            var error = Assert.Throws<InvalidPluginExecutionException>(() => context.ExecuteTransactional<RuleRevisionGuardPlugin>(request));
            Assert.Contains("Create and save a draft", error.Message);
        }

        [Theory]
        [InlineData("Associate")]
        [InlineData("Disassociate")]
        public void Relationship_messages_cannot_bypass_publication_guards(string message)
        {
            var context = Context();
            var request = new XrmFakedPluginExecutionContext { Stage = 20, MessageName = message, PrimaryEntityName = "",
                InputParameters = new ParameterCollection {
                    { "Target", new EntityReference("mlc_rule", Guid.NewGuid()) },
                    { "RelatedEntities", new EntityReferenceCollection { new EntityReference(PublicationSchema.Revision, Guid.NewGuid()) } } } };
            Assert.Contains("Use record Update", Assert.Throws<InvalidPluginExecutionException>(() => context.ExecuteTransactional<RuleRevisionGuardPlugin>(request)).Message);
            request.InputParameters["Target"] = new EntityReference("account", Guid.NewGuid());
            request.InputParameters["RelatedEntities"] = new EntityReferenceCollection { new EntityReference("contact", Guid.NewGuid()) };
            context.ExecuteTransactional<RuleRevisionGuardPlugin>(request);
        }

        [Fact]
        public void Restore_requires_only_the_rule_id_after_the_API_privilege_gate()
        {
            var id = Guid.NewGuid(); var context = Context(Rule(id)); var service = context.GetOrganizationService(); var revision = Freeze(service, id);
            var draftId = OpenDraft(context, id);
            var rights = AccessRights.ReadAccess;
            context.AddExecutionMock<RetrievePrincipalAccessRequest>(_ => new RetrievePrincipalAccessResponse {
                Results = new ParameterCollection { { "AccessRights", rights } } });
            var request = new XrmFakedPluginExecutionContext { Stage = 30, MessageName = "mlc_RestoreRuleDraft", InitiatingUserId = Guid.NewGuid(),
                InputParameters = new ParameterCollection { { "RuleId", draftId.ToString() } } };
            context.ExecuteTransactional<RuleRevisionApi>(request);
            Assert.Equal(revision.Id, service.Retrieve("mlc_rule", id, new ColumnSet(true)).GetAttributeValue<EntityReference>(PublicationSchema.Pointer).Id);
        }

        [Fact]
        public void Publication_validates_the_latest_saved_graph_without_a_stale_hash_veto()
        {
            var id = Guid.NewGuid(); var context = Context(Rule(id)); var service = context.GetOrganizationService(); var revision = Freeze(service, id);
            var draftId = OpenDraft(context, id);
            var hash = RuleSnapshot.Capture(service, draftId).Hash();
            var model = service.Retrieve("mlc_rule", draftId, new ColumnSet(true)).GetAttributeValue<EntityReference>("mlc_roottableconfig");
            service.Update(new Entity("mlc_tableconfig", model.Id) { ["mlc_name"] = "Changed after validation" });
            var target = new Entity("mlc_rule", draftId) { ["statuscode"] = new OptionSetValue(753840000), [PublicationSchema.PublishHash] = hash };
            var request = new XrmFakedPluginExecutionContext { MessageName = "Update", Stage = 20, PrimaryEntityName = "mlc_rule",
                InputParameters = new ParameterCollection { { "Target", target } } };
            context.ExecuteTransactional<RulePublishPlugin>(request);
            Assert.NotEqual(revision.Id, service.Retrieve("mlc_rule", id, new ColumnSet(true)).GetAttributeValue<EntityReference>(PublicationSchema.Pointer).Id);
            Assert.Equal("Changed after validation", Read(service, id).Rows.Single(row => row.Id == model.Id).ToSdk().GetAttributeValue<string>("mlc_name"));
        }

        [Fact]
        public void Publication_validates_and_prepares_a_new_pointer_without_unpublishing()
        {
            var id = Guid.NewGuid(); var context = Context(Rule(id)); var service = context.GetOrganizationService(); var revision = Freeze(service, id);
            var draftId = OpenDraft(context, id);
            var target = new Entity("mlc_rule", draftId) { ["statuscode"] = new OptionSetValue(753840000), [PublicationSchema.PublishHash] = RuleSnapshot.Capture(service, draftId).Hash() };
            var request = new XrmFakedPluginExecutionContext { MessageName = "Update", Stage = 20, PrimaryEntityName = "mlc_rule", InitiatingUserId = Guid.NewGuid(),
                InputParameters = new ParameterCollection { { "Target", target } } };
            context.ExecuteTransactional<RulePublishPlugin>(request);
            var active = service.Retrieve("mlc_rule", id, new ColumnSet(true));
            Assert.Equal(2, active.GetAttributeValue<int>(PublicationSchema.Number));
            Assert.NotEqual(revision.Id, active.GetAttributeValue<EntityReference>(PublicationSchema.Pointer).Id);
            Assert.Equal(1, target.GetAttributeValue<OptionSetValue>("statuscode").Value);
            Assert.Equal(753840000, service.Retrieve("mlc_rule", id, new ColumnSet(true)).GetAttributeValue<OptionSetValue>("statuscode").Value);
        }

        [Fact]
        public void Restore_replaces_only_the_draft_and_clones_its_shared_model()
        {
            var id = Guid.NewGuid(); var rows = Rule(id); var context = Context(rows); var service = context.GetOrganizationService(); var revision = Freeze(service, id);
            var snapshot = Read(service, id);
            service.Update(new Entity("mlc_ruleaction", rows[3].Id) { ["mlc_message"] = "Draft edit" });
            service.Update(new Entity("mlc_tableconfig", Model) { ["mlc_name"] = "Other users model" });
            RuleRevisionApi.Restore(service, service.Retrieve("mlc_rule", id, new ColumnSet(true)), snapshot);
            var header = service.Retrieve("mlc_rule", id, new ColumnSet(true));
            Assert.Equal(revision.Id, header.GetAttributeValue<EntityReference>(PublicationSchema.Pointer).Id);
            Assert.NotEqual(Model, header.GetAttributeValue<EntityReference>("mlc_roottableconfig").Id);
            Assert.Equal("Other users model", service.Retrieve("mlc_tableconfig", Model, new ColumnSet(true)).GetAttributeValue<string>("mlc_name"));
            Assert.Equal("Live", new RuleActionLoader(service).LoadActionsByRule(new[] { id })[id].Single().Message);
        }

        [Fact]
        public void Restore_remaps_references_but_preserves_literal_guids_and_escaped_tokens()
        {
            var id = Guid.NewGuid(); var rows = Rule(id);
            rows[3]["mlc_message"] = $"Literal {Model} escaped {{{{node:{Model}.name}}}} field {{node:{Model}.name}}";
            rows[3]["mlc_fieldmapping"] = $"[{{\"target\":\"name\",\"source\":\"literal\",\"value\":\"{Model}\"}},{{\"target\":\"description\",\"source\":\"node\",\"node\":\"{Model}\",\"column\":\"name\"}}]";
            rows[2]["mlc_comparisonvalue"] = Model.ToString();
            var context = Context(rows); var service = context.GetOrganizationService(); Freeze(service, id);
            RuleRevisionApi.Restore(service, service.Retrieve("mlc_rule", id, new ColumnSet(true)), Read(service, id));
            var model = service.Retrieve("mlc_rule", id, new ColumnSet(true)).GetAttributeValue<EntityReference>("mlc_roottableconfig").Id;
            var action = new RuleActionLoader(service).LoadActionsByRule(new[] { id })[id].Single();
            Assert.Equal($"Literal {Model} escaped {{{{node:{Model}.name}}}} field {{node:{model}.name}}", action.Message);
            var mapping = MLC.RulesEngine.Core.Actions.FieldMappingParser.Parse(action.FieldMapping);
            Assert.Equal(Model.ToString(), mapping[0].Value);
            Assert.Equal(model, mapping[1].Node);
            var condition = RuleSnapshot.Capture(service, id).Rows.Single(r => r.Entity == "mlc_rulecondition").ToSdk();
            Assert.Equal(Model.ToString(), condition.GetAttributeValue<string>("mlc_comparisonvalue"));
        }

        // ─── Node GUIDs inside relative-date filters (mlc_value / mlc_expressionfilters / mapping filters) ──

        private static string AnchorOn(Guid node) =>
            "{\"anchor\":{\"kind\":\"field\",\"node\":\"" + node + "\",\"column\":\"createdon\"},\"op\":\"add\",\"amount\":30,\"unit\":\"days\"}";

        // One filter map: a FieldReference leaf (valueNodeId), a date-expression leaf whose anchor
        // node sits inside the JSON-string `value`, a literal leaf whose `value` is a GUID-shaped
        // string (must NOT be remapped), and an EXISTS (collectionNodeId).
        private static string FilterMap(Guid node) =>
            "{\"f1\":{\"kind\":\"group\",\"op\":\"and\",\"rules\":["
            + "{\"kind\":\"rule\",\"column\":\"name\",\"operator\":1,\"valueSource\":2,\"valueNodeId\":\"" + node + "\",\"valueColumn\":\"name\"},"
            + "{\"kind\":\"rule\",\"column\":\"createdon\",\"operator\":6,\"valueSource\":4,\"value\":\"" + AnchorOn(node).Replace("\"", "\\\"") + "\"},"
            + "{\"kind\":\"rule\",\"column\":\"name\",\"operator\":1,\"valueSource\":1,\"value\":\"" + node + "\"},"
            + "{\"kind\":\"exists\",\"collectionNodeId\":\"" + node + "\",\"minCount\":1,\"sub\":{\"kind\":\"group\",\"op\":\"and\",\"rules\":[]}}"
            + "]}}";

        private static void AssertFilterMapRemapped(Dictionary<string, NodeFilterGroup> filters, Guid model)
        {
            var rules = filters["f1"].Criteria;
            Assert.Equal(model, rules[0].ComparisonValueNodeId);
            Assert.True(DateExprSpec.TryGetAnchorNode(rules[1].Value, out var anchor));
            Assert.Equal(model, anchor);
            Assert.Equal(Model.ToString(), rules[2].Value);   // a literal value is never remapped
            Assert.Equal(model, rules[3].CollectionNodeId);
        }

        private static List<Entity> RuleWithDateFilters(Guid id)
        {
            var rows = Rule(id);
            var condition = rows[2];
            condition["mlc_expressionfilters"] = FilterMap(Model);
            var filterGroup = RefRow("mlc_nodefiltergroup", Guid.NewGuid(), "mlc_conditiongroup", "mlc_conditiongroup", rows[1].Id);
            filterGroup["mlc_rulecondition"] = condition.ToEntityReference();
            filterGroup["mlc_tableconfignode"] = new EntityReference("mlc_tableconfig", Model);
            filterGroup["mlc_logicaloperator"] = new OptionSetValue(1);
            var dated = RefRow("mlc_nodefiltercriterion", Guid.NewGuid(), "mlc_filtergroup", "mlc_nodefiltergroup", filterGroup.Id);
            dated["mlc_fieldname"] = "createdon"; dated["mlc_operator"] = "le";
            dated["mlc_comparisonvaluesource"] = new OptionSetValue(4); dated["mlc_value"] = AnchorOn(Model);
            var literal = RefRow("mlc_nodefiltercriterion", Guid.NewGuid(), "mlc_filtergroup", "mlc_nodefiltergroup", filterGroup.Id);
            literal["mlc_fieldname"] = "name"; literal["mlc_operator"] = "eq";
            literal["mlc_comparisonvaluesource"] = new OptionSetValue(1); literal["mlc_value"] = Model.ToString();
            rows[3]["mlc_fieldmapping"] = "[{\"target\":\"description\",\"source\":\"mathexpr\",\"expression\":\"sum(node:" + Model + ".revenue filter:f1)\","
                + "\"filters\":" + FilterMap(Model) + "}]";
            rows.Add(filterGroup); rows.Add(dated); rows.Add(literal);
            return rows;
        }

        private static void AssertDateFiltersRemapped(IOrganizationService service, Guid ruleId)
        {
            var model = service.Retrieve("mlc_rule", ruleId, new ColumnSet(true)).GetAttributeValue<EntityReference>("mlc_roottableconfig").Id;
            Assert.NotEqual(Model, model);
            var snapshot = RuleSnapshot.Capture(service, ruleId).Rows.Select(r => r.ToSdk()).ToList();

            // (a) mlc_nodefiltercriterion.mlc_value when the source is DateExpression (4) only.
            var criteria = snapshot.Where(r => r.LogicalName == "mlc_nodefiltercriterion").ToList();
            var dated = criteria.Single(r => r.GetAttributeValue<OptionSetValue>("mlc_comparisonvaluesource").Value == 4);
            Assert.True(DateExprSpec.TryGetAnchorNode(dated.GetAttributeValue<string>("mlc_value"), out var anchor));
            Assert.Equal(model, anchor);
            var literal = criteria.Single(r => r.GetAttributeValue<OptionSetValue>("mlc_comparisonvaluesource").Value == 1);
            Assert.Equal(Model.ToString(), literal.GetAttributeValue<string>("mlc_value"));

            // (b) mlc_rulecondition.mlc_expressionfilters.
            var condition = snapshot.Single(r => r.LogicalName == "mlc_rulecondition");
            AssertFilterMapRemapped(MLC.RulesEngine.Core.Actions.AggregateFilterParser.ParseJson(
                condition.GetAttributeValue<string>("mlc_expressionfilters"), "test"), model);

            // (c) date anchors inside field-mapping `filters` leaves (plus the existing node ids).
            var action = snapshot.Single(r => r.LogicalName == "mlc_ruleaction");
            var entry = MLC.RulesEngine.Core.Actions.FieldMappingParser.Parse(action.GetAttributeValue<string>("mlc_fieldmapping")).Single();
            AssertFilterMapRemapped(entry.Filters, model);
        }

        [Fact]
        public void Restore_remaps_node_ids_inside_date_expression_filters()
        {
            var id = Guid.NewGuid(); var context = Context(RuleWithDateFilters(id)); var service = context.GetOrganizationService(); Freeze(service, id);
            RuleRevisionApi.Restore(service, service.Retrieve("mlc_rule", id, new ColumnSet(true)), Read(service, id));
            AssertDateFiltersRemapped(service, id);
        }

        [Fact]
        public void Opening_a_working_draft_remaps_node_ids_inside_date_expression_filters()
        {
            var id = Guid.NewGuid(); var context = Context(RuleWithDateFilters(id)); var service = context.GetOrganizationService(); Freeze(service, id);
            var draftId = OpenDraft(context, id);
            Assert.NotEqual(id, draftId);
            AssertDateFiltersRemapped(service, draftId);
        }
    }
}
