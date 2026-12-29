using MLC.RulesEngine.Core.Models;
using MLC.RulesEngine.Schema;
using Xunit;

namespace MLC.RulesEngine.Tests
{
    public class RuleLifecycleModelTests
    {
        [Fact]
        public void RuleStatus_values()
        {
            Assert.Equal(1, (int)RuleStatus.Draft);
            Assert.Equal(753840000, (int)RuleStatus.Published);
            Assert.Equal(2, (int)RuleStatus.Archived);
        }

        [Fact]
        public void SchemaNames_qualify_effective_dates()
        {
            Assert.Equal("mlc_effectivefrom", SchemaNames.Qualify(SchemaNames.Rule.EffectiveFrom));
            Assert.Equal("mlc_effectiveto", SchemaNames.Qualify(SchemaNames.Rule.EffectiveTo));
        }
    }
}
