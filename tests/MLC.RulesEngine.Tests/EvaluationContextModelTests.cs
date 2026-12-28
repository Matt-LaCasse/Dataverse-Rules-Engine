using MLC.RulesEngine.Core.Models;
using MLC.RulesEngine.Schema;
using Xunit;

namespace MLC.RulesEngine.Tests
{
    public class EvaluationContextModelTests
    {
        [Fact]
        public void EvaluationContext_has_user_and_system_values()
        {
            Assert.Equal(1, (int)RuleEvaluationContext.User);
            Assert.Equal(2, (int)RuleEvaluationContext.System);
        }

        [Fact]
        public void SchemaNames_exposes_evaluationcontext_fragment()
        {
            Assert.Equal("mlc_evaluationcontext", SchemaNames.Qualify(SchemaNames.Rule.EvaluationContext));
            Assert.Equal("evaluationcontext", SchemaNames.OptionSets.EvaluationContext);
        }
    }
}
