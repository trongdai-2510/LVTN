import type { Node as DocumentNode } from '@tiptap/pm/model';

export function isEditorDocumentUnchanged(current: DocumentNode, saved: DocumentNode): boolean {
  if (current.eq(saved)) return true;

  // StarterKit adds a caret paragraph after lists, tables and images. This
  // housekeeping transaction must not turn a freshly loaded page into an edit.
  const paragraph = saved.type.schema.nodes.paragraph;
  if (!paragraph || !saved.lastChild || saved.lastChild.type === paragraph) return false;
  const withCaret = saved.copy(saved.content.addToEnd(paragraph.create()));
  return current.eq(withCaret);
}
