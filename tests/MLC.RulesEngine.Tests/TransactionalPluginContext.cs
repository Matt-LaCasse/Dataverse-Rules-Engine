using System.ServiceModel;
using FakeItEasy;
using FakeXrmEasy;
using Microsoft.Xrm.Sdk;

namespace MLC.RulesEngine.Tests
{
    // FakeXrmEasy v1 derives IsInTransaction from stage 20/40 and ignores the context
    // value for Custom API main operation (30). Supply that platform property explicitly.
    public class TransactionalPluginContext : XrmFakedContext
    {
        public TransactionalPluginContext()
        {
            const string message = "The status is not a valid status code for state code on mlc_rule.";
            var service = GetOrganizationService();
            A.CallTo(() => service.Update(A<Entity>.That.Matches(row => HasWrongStatus(row), "a rule status of the other state")))
                .Throws(() => new FaultException<OrganizationServiceFault>(new OrganizationServiceFault { Message = message }, message));
        }

        // Archived (2) belongs to the inactive state and every other rule status to the active one.
        private bool HasWrongStatus(Entity row)
        {
            if (row?.LogicalName != "mlc_rule" || !(row.GetAttributeValue<OptionSetValue>("statuscode") is OptionSetValue status)) return false;
            var state = row.GetAttributeValue<OptionSetValue>("statecode");
            if (state == null && Data.TryGetValue("mlc_rule", out var rules) && rules.TryGetValue(row.Id, out var stored))
                state = stored.GetAttributeValue<OptionSetValue>("statecode");
            return (status.Value == 2) != (state?.Value == 1);
        }

        public void ExecuteTransactional<T>(XrmFakedPluginExecutionContext context) where T : IPlugin, new() =>
            ExecuteTransactional(context, new T());

        /// <summary>Runs a pre-built plug-in instance (e.g. one given a test seam through its constructor).</summary>
        public void ExecuteTransactional(XrmFakedPluginExecutionContext context, IPlugin plugin)
        {
            context.SharedVariables = context.SharedVariables ?? new ParameterCollection();
            var provider = GetFakedServiceProvider(context);
            var execution = (IPluginExecutionContext)provider.GetService(typeof(IPluginExecutionContext));
            A.CallTo(() => execution.IsInTransaction).Returns(true);
            A.CallTo(() => execution.ParentContext).Returns(context.ParentContext);
            A.CallTo(() => execution.CorrelationId).Returns(context.CorrelationId);
            A.CallTo(() => provider.GetService(typeof(IPluginExecutionContext))).Returns(execution);
            plugin.Execute(provider);
        }
    }
}
