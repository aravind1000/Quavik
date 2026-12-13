-- Replace the constrained column without depending on database-generated V7 CHECK names.
-- Stored language IDs and all private source text remain unchanged.
drop index ix_workspace_snippets_owner;
alter table workspace_snippets add column language_expanded varchar(64);
update workspace_snippets set language_expanded=language;
alter table workspace_snippets drop column language;
alter table workspace_snippets rename column language_expanded to language;
alter table workspace_snippets alter column language set not null;
alter table workspace_snippets add constraint ck_workspace_snippet_language check(language in (
 'ABAP','AES','APEX','AZCLI','BAT','BICEP','C','CAMELIGO','CLOJURE','COFFEESCRIPT','CPP','CSHARP','CSP','CSS','CYPHER','DART',
 'DOCKERFILE','ECL','ELIXIR','FLOW9','FREEMARKER2',
 'FREEMARKER2.TAG-ANGLE.INTERPOLATION-BRACKET','FREEMARKER2.TAG-ANGLE.INTERPOLATION-DOLLAR',
 'FREEMARKER2.TAG-AUTO.INTERPOLATION-BRACKET','FREEMARKER2.TAG-AUTO.INTERPOLATION-DOLLAR',
 'FREEMARKER2.TAG-BRACKET.INTERPOLATION-BRACKET','FREEMARKER2.TAG-BRACKET.INTERPOLATION-DOLLAR',
 'FSHARP','GO','GRAPHQL','HANDLEBARS','HCL','HTML','INI','JAVA','JAVASCRIPT','JSON','JULIA','KOTLIN','LESS','LEXON','LIQUID',
 'LUA','M3','MARKDOWN','MDX','MIPS','MSDAX','MYSQL','OBJECTIVE-C','PASCAL','PASCALIGO','PERL','PGSQL','PHP','PLA','PLAINTEXT',
 'POSTIATS','POWERQUERY','POWERSHELL','PROTO','PUG','PYTHON','QSHARP','R','RAZOR','REDIS','REDSHIFT','RESTRUCTUREDTEXT',
 'RUBY','RUST','SB','SCALA','SCHEME','SCSS','SHELL','SOL','SPARQL','SQL','ST','SWIFT','SYSTEMVERILOG','TCL','TWIG','TYPESCRIPT',
 'TYPESPEC','VB','VERILOG','WGSL','XML','YAML'
));
create index ix_workspace_snippets_owner on workspace_snippets(account_id,language,updated_at);
