using System;
using System.Collections.Generic;
using System.Linq;
using MLC.RulesEngine.Core.Evaluation;
using MLC.RulesEngine.Core.Execution;
using MLC.RulesEngine.Core.Models;
using MLC.RulesEngine.Core.Resolution;
using Microsoft.Xrm.Sdk;
using Xunit;

namespace MLC.RulesEngine.Tests
{
    public class ConditionGroupEvaluatorTests
    {
        private static readonly Guid NodeId = Guid.NewGuid();

        private static bool Passes(ConditionGroup group)
        {
            var node = new TableConfig { Id = NodeId, TableLogicalName = "account", ConfigType = TableConfigType.RootTable };
            var cache = new QueryResultCache();
            cache.Store(NodeId, new List<Entity> { new Entity("account", Guid.NewGuid()) { ["name"] = "Acme" } });
            var conditions = new ConditionEvaluator(cache, TestTree.Tree(node), new FieldValueResolver());
            return new ConditionGroupEvaluator(conditions).EvaluateGroup(group).Passed;
        }

        // A condition on the record's name that holds or does not.
        private static RuleCondition Is(bool holds) => new RuleCondition
        {
            Id = Guid.NewGuid(), ConditionType = ConditionType.FieldComparison, TableConfigNodeId = NodeId,
            ComparisonColumn = "name", ComparisonOperator = ComparisonOperator.Equals,
            ComparisonValue = holds ? "Acme" : "Other", ValueSource = ComparisonValueSource.Literal,
        };

        private static ConditionGroup Group(LogicalOperator op, bool[] conditions, params ConditionGroup[] children) => new ConditionGroup
        {
            Id = Guid.NewGuid(), LogicalOperator = op, NodeFilterGroups = new List<NodeFilterGroup>(),
            Conditions = conditions.Select(Is).ToList(), ChildGroups = children.ToList(),
        };

        private static readonly bool[] None = new bool[0];

        [Theory]
        [InlineData(true, true, true)]
        [InlineData(true, false, true)]
        [InlineData(false, true, true)]
        [InlineData(false, false, false)]
        public void Match_any_inside_match_all_needs_one_condition(bool first, bool second, bool expected)
            => Assert.Equal(expected, Passes(Group(LogicalOperator.And, new[] { true }, Group(LogicalOperator.Or, new[] { first, second }))));

        [Theory]
        [InlineData(true, true, true)]
        [InlineData(true, false, false)]
        [InlineData(false, false, false)]
        public void Match_all_inside_match_any_counts_when_all_its_conditions_hold(bool first, bool second, bool expected)
            => Assert.Equal(expected, Passes(Group(LogicalOperator.Or, new[] { false }, Group(LogicalOperator.And, new[] { first, second }))));

        [Fact]
        public void A_failed_direct_condition_still_fails_match_all()
            => Assert.False(Passes(Group(LogicalOperator.And, new[] { false }, Group(LogicalOperator.Or, new[] { true, false }))));

        [Fact]
        public void Groups_nest_more_than_one_level()
            => Assert.True(Passes(Group(LogicalOperator.And, None,
                Group(LogicalOperator.Or, new[] { false }, Group(LogicalOperator.And, None, Group(LogicalOperator.Or, new[] { false, true }))))));
    }
}
