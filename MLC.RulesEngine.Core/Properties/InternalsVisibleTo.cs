using System.Runtime.CompilerServices;

// The engine's reference-extraction helpers (FieldMappingReferences, MathExpr.*Refs,
// TemplateRenderer.Tokenize/NodeReferences, DateExprSpec.Parse) are implementation details
// behind RuleReferences; the per-kind truth-table tests still pin them.
//
// Core is compiled into the strong-named plug-in assembly, and a strong-named assembly can
// only grant friend access to an assembly identified by public key. The key named here is
// the DEVELOPMENT key (MLC.Dev.snk), which is committed to this repository and which
// every ordinary build signs with -- so the test assembly is admitted on a normal checkout
// with no key of your own.
//
// Official release artifacts are signed with a different, unpublished key. That does not
// affect this declaration: it names the friend's key, not the granting assembly's, so a
// release build compiles unchanged. See Directory.Build.props.
[assembly: InternalsVisibleTo("MLC.RulesEngine.Tests, PublicKey=" +
    "002400000480000014010000060200000024000052534131000800000100010041c2bc63ec54650d691f4d73c7d0e9ac9c28321b0f848fd614ce18602afe5374b3fc15f978bb45d7c54976985581a04f" +
    "5f10d2232cec07ed46a424d858d875321bcf5f7ecd9b05a17cc3ab6f8b607d28243dc3c7ed0a4811476e27cdb99a97f86a9bc6fc8a7ab98c7302375687caca9e4ddb0db0d17ccad44a6fd7c073a78660" +
    "e636834cf0b4628d7c2660ecdbd3f5ce8e36d4a4644e67c1937b012945387e3ac6a1d72081ded733dd4658d15bee9119e50d036a78af6f74af1d13d0c0753734bff4229bdbfd4030aa83de3dc0ef9feb" +
    "4774a89e70081a5169acb05fccbebb62bf7f9abd73520667350802e22c8581ef55e44f0f9aa366a7ae26f8a1be8993f2")]
