export type NiaEvidence = { evidence_id: string; tool_name: string; read_at: string; kind: string; data: unknown; required_permissions: string[] };
export type NiaWorkflow = { id: string; question: string; status: string; error_code: string | null; needs_refresh: boolean;
  result: { kind: string; answer: string; source_ids: string[] } | null; evidence: NiaEvidence[];
  steps: { id: string; tool_name: string; status: string; error_code: string | null }[] };
export type NiaProposal = { id: string; status: string; expires_at: string; required_permissions: string[]; result?: { state?: string; revision_id?: string;product_group_id?:string;review_status?:string } | null;
  spec: { resource: string; target_id: string; operation: string; value: string | number | null | {attribute_name:string;attribute_value:string;add_if_missing:boolean} };
  preview: { field: string; before: unknown; after: unknown; warning: string;model_code?:string;product_group_id?:string } };
export type NiaDetail = { conversation: { id: string; title: string }; workflows: NiaWorkflow[]; proposals: NiaProposal[] };
export type NiaTool = { name: string; description: string; required_permissions: string[] };
