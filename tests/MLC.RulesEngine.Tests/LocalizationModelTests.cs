using MLC.RulesEngine.Core.Models;
using MLC.RulesEngine.Schema;
using Xunit;

namespace MLC.RulesEngine.Tests
{
    public class LocalizationModelTests
    {
        [Fact]
        public void RuleAction_has_empty_localized_messages_by_default()
        {
            var a = new RuleAction();
            Assert.NotNull(a.LocalizedMessages);
            Assert.Empty(a.LocalizedMessages);
        }

        [Fact]
        public void SchemaNames_qualify_localizedmessage()
        {
            Assert.Equal("mlc_localizedmessage", SchemaNames.Qualify(SchemaNames.LocalizedMessage.Entity));
            Assert.Equal("mlc_languagecode", SchemaNames.Qualify(SchemaNames.LocalizedMessage.LanguageCode));
            Assert.Equal("mlc_message", SchemaNames.Qualify(SchemaNames.LocalizedMessage.Message));
            Assert.Equal("mlc_ruleaction", SchemaNames.Qualify(SchemaNames.LocalizedMessage.RuleAction));
        }
    }
}
