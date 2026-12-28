using System;
using MLC.RulesEngine.Core.Models;
using MLC.RulesEngine.Schema;
using Xunit;

namespace MLC.RulesEngine.Tests
{
    public class ChannelModelTests
    {
        [Fact]
        public void RuleChannel_values_match_choice_contract()
        {
            Assert.Equal(1, (int)RuleChannel.Standard);
            Assert.Equal(2, (int)RuleChannel.Portal);
        }

        [Fact]
        public void RuleChannel_has_exactly_two_members()
        {
            // Value 3 ("Application") is retired; re-adding a member must fail loudly.
            var members = Enum.GetValues(typeof(RuleChannel));
            Assert.Equal(2, members.Length);
        }

        [Fact]
        public void SchemaNames_qualify_channel_choice_and_column()
        {
            Assert.Equal("mlc_channel", SchemaNames.Qualify(SchemaNames.OptionSets.Channel));
            Assert.Equal("mlc_channels", SchemaNames.Qualify(SchemaNames.Rule.Channels));
        }
    }
}
