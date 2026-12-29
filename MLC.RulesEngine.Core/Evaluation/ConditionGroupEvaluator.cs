using System.Collections.Generic;
using System.Linq;
using Microsoft.Xrm.Sdk;
using MLC.RulesEngine.Core.Models;

namespace MLC.RulesEngine.Core.Evaluation
{
    // ─── Condition Group Evaluator ────────────────────────────────────────────

    /// <summary>
    /// Recursively evaluates a ConditionGroup tree.
    /// Applies the group's LogicalOperator across all direct conditions and child groups.
    /// Returns a GroupEvaluationResult with Passed status and all FailedConditions.
    /// </summary>
    public class ConditionGroupEvaluator
    {
        private readonly ConditionEvaluator _conditionEvaluator;

        public ConditionGroupEvaluator(ConditionEvaluator conditionEvaluator)
        {
            _conditionEvaluator = conditionEvaluator;
        }

        public GroupEvaluationResult EvaluateGroup(ConditionGroup group, Entity root = null)
        {
            var conditionResults = new List<ConditionEvaluationResult>();
            var childResults = new List<GroupEvaluationResult>();

            foreach (var condition in group.Conditions)
                conditionResults.Add(
                    _conditionEvaluator.EvaluateCondition(condition, group, root));

            foreach (var childGroup in group.ChildGroups)
                childResults.Add(EvaluateGroup(childGroup, root));

            // A nested group counts as one result, like a condition.
            var results = conditionResults.Select(r => r.Passed).Concat(childResults.Select(r => r.Passed)).ToList();
            var passed = group.LogicalOperator switch
            {
                LogicalOperator.And => results.All(r => r),
                LogicalOperator.Or => results.Any(r => r),
                _ => throw new InvalidPluginExecutionException(
                    $"Unsupported LogicalOperator on condition group {group.Id}")
            };

            return new GroupEvaluationResult
            {
                Passed = passed,
                FailedConditions = conditionResults.Where(r => !r.Passed)
                    .Concat(childResults.Where(r => !r.Passed).SelectMany(r => r.FailedConditions)).ToList()
            };
        }
    }
}
