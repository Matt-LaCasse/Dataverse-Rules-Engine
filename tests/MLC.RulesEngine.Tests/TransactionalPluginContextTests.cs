using System;
using System.ServiceModel;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;
using Xunit;

namespace MLC.RulesEngine.Tests
{
    // The test service refuses what Dataverse refuses: a rule status that belongs to the other state.
    public class TransactionalPluginContextTests
    {
        private const int Draft = 1, Archived = 2, Published = 753840000;

        private static (IOrganizationService service, Guid id) Rule(int state, int status)
        {
            var id = Guid.NewGuid();
            var context = new TransactionalPluginContext();
            context.Initialize(new[] { new Entity("mlc_rule", id) { ["statecode"] = new OptionSetValue(state), ["statuscode"] = new OptionSetValue(status) } });
            return (context.GetOrganizationService(), id);
        }

        private static Entity Patch(Guid id, int? state, int status)
        {
            var patch = new Entity("mlc_rule", id) { ["statuscode"] = new OptionSetValue(status) };
            if (state != null) patch["statecode"] = new OptionSetValue(state.Value);
            return patch;
        }

        [Theory]
        [InlineData(0, Published, null, Archived)]
        [InlineData(0, Draft, 0, Archived)]
        [InlineData(1, Archived, null, Published)]
        [InlineData(0, Draft, 1, Published)]
        public void Update_with_a_status_that_does_not_match_the_state_is_refused(int state, int status, int? newState, int newStatus)
        {
            var (service, id) = Rule(state, status);
            var error = Assert.Throws<FaultException<OrganizationServiceFault>>(() => service.Update(Patch(id, newState, newStatus)));
            Assert.Contains("is not a valid status code for state code", error.Message);
            Assert.Equal(status, service.Retrieve("mlc_rule", id, new ColumnSet(true)).GetAttributeValue<OptionSetValue>("statuscode").Value);
        }

        [Theory]
        [InlineData(0, Published, 1, Archived)]
        [InlineData(1, Archived, 0, Published)]
        [InlineData(0, Draft, null, Published)]
        public void Update_with_a_matching_status_is_saved(int state, int status, int? newState, int newStatus)
        {
            var (service, id) = Rule(state, status);
            service.Update(Patch(id, newState, newStatus));
            Assert.Equal(newStatus, service.Retrieve("mlc_rule", id, new ColumnSet(true)).GetAttributeValue<OptionSetValue>("statuscode").Value);
        }
    }
}
