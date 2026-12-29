using System;
using System.Linq;
using MLC.RulesEngine.Core.Models;
using MLC.RulesEngine.Core.Resolution;
using MLC.RulesEngine.Schema;
using Microsoft.Xrm.Sdk;
using Xunit;

namespace MLC.RulesEngine.Tests
{
    public class ChannelFilterTests
    {
        private static Entity Rule(params int[] channelValues)
        {
            var e = new Entity(SchemaNames.Qualify(SchemaNames.Rule.Entity), Guid.NewGuid());
            if (channelValues.Length > 0)
                e[SchemaNames.Qualify(SchemaNames.Rule.Channels)] =
                    new OptionSetValueCollection(channelValues.Select(v => new OptionSetValue(v)).ToList());
            return e;
        }

        [Fact]
        public void Empty_channels_applies_to_every_channel()
        {
            var rule = Rule(); // no mlc_channels attribute set
            Assert.True(ChannelFilter.Applies(rule, RuleChannel.Standard));
            Assert.True(ChannelFilter.Applies(rule, RuleChannel.Portal));
        }

        [Fact]
        public void Contained_channel_applies()
            => Assert.True(ChannelFilter.Applies(
                Rule((int)RuleChannel.Standard, (int)RuleChannel.Portal), RuleChannel.Portal));

        [Fact]
        public void Excluded_channel_does_not_apply()
            => Assert.False(ChannelFilter.Applies(Rule((int)RuleChannel.Portal), RuleChannel.Standard));

        [Fact]
        public void Legacy_application_value_counts_as_Standard()
        {
            // A rule authored while mlc_channel 3 ("Application") existed keeps firing on Standard
            // and is still excluded from Portal.
            var rule = Rule(ChannelFilter.LegacyApplicationValue);
            Assert.True(ChannelFilter.Applies(rule, RuleChannel.Standard));
            Assert.False(ChannelFilter.Applies(rule, RuleChannel.Portal));
        }
    }
}
