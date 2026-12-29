using System;
using System.Collections.Generic;
using Microsoft.Xrm.Sdk;
using MLC.RulesEngine.Core.Models;
using MLC.RulesEngine.Core.Resolution;
using MLC.RulesEngine.Core.Validation;
using MLC.RulesEngine.Core.Publication;
using MLC.RulesEngine.Plugin.Publication;
using MLC.RulesEngine.Plugin.DataUpdates;
using MLC.RulesEngine.Schema;
using Microsoft.Xrm.Sdk.Query;

namespace MLC.RulesEngine.Plugin
{
    /// <summary>
    /// Pre-operation publication on mlc_rule Update. Each explicit Published status write
    /// validates the saved draft and prepares a new immutable revision in the same transaction.
    /// </summary>
    public class RulePublishPlugin : PluginBase
    {
        private readonly IReadOnlyList<IDataUpdate> _updates;

        public RulePublishPlugin() : this(DataUpdateRegistry.All) { }

        /// <summary>Tests supply the data updates the publish gate checks.</summary>
        internal RulePublishPlugin(IReadOnlyList<IDataUpdate> updates) : base(typeof(RulePublishPlugin))
        {
            _updates = updates;
        }

        protected override void ExecuteCdsPlugin(ILocalPluginContext localPluginContext)
        {
            if (localPluginContext == null) throw new ArgumentNullException(nameof(localPluginContext));

            var context = localPluginContext.PluginExecutionContext;
            var service = localPluginContext.SystemUserService;

            if (!context.InputParameters.TryGetValue("Target", out var t) || !(t is Entity target)) return;

            if (target.GetAttributeValue<OptionSetValue>("statuscode")?.Value != (int)RuleStatus.Published) return;

            RulePublication.Publish(context, service, target, _updates);
        }
    }
}
