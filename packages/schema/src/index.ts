export {
  DRAFT_TO_VALIDATOR,
  SCHEMA_DRAFTS,
  detectDraft,
  type DraftDetection,
  type SchemaDraft,
} from './drafts';
export {
  LOCAL_SCHEMA_BASE,
  instancePointer,
  localSchemaUri,
  prepareValidator,
  splitSummaryIssues,
  validateInstance,
  type LoadedSchema,
  type PreparedValidator,
  type ValidateOptions,
  type ValidateResult,
  type ValidationIssue,
} from './validate';
export { schemaCoverage, type SchemaCoverage } from './keywords';
