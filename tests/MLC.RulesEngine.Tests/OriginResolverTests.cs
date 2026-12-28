using MLC.RulesEngine.Core.Models;
using MLC.RulesEngine.Core.Resolution;
using Xunit;

namespace MLC.RulesEngine.Tests
{
    public class OriginResolverTests
    {
        [Fact]
        public void Portal_call_resolves_Portal()
            => Assert.Equal(RuleChannel.Portal, OriginResolver.Resolve(true));

        [Fact]
        public void Non_portal_call_resolves_Standard()
            => Assert.Equal(RuleChannel.Standard, OriginResolver.Resolve(false));
    }
}
