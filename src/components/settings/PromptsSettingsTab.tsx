import type { ComponentProps } from 'react';
import PromptEditor from '../PromptEditor';
import PromptListView from '../PromptListView';
import { PromptTemplate } from '../../services/prompts';
import type { PlaceholderContext } from '../../services/placeholderCheck';

interface Props {
  mode: 'list' | 'edit';
  /** Remount key for the list (changes after a prompt sync so the list re-reads storage). */
  listKey: string;
  editingPromptId: string | null;
  listProps: ComponentProps<typeof PromptListView>;
  aiNotes: string[] | undefined;
  onCancelEdit: () => void;
  placeholderContext: PlaceholderContext;
  /** A red (not set up) placeholder was clicked in the editor. */
  onFixPlaceholder: (name: string) => void;
}

export default function PromptsSettingsTab({ mode, listKey, editingPromptId, listProps, aiNotes, onCancelEdit, placeholderContext, onFixPlaceholder }: Props) {
  if (mode === 'list') {
    return <PromptListView key={listKey} {...listProps} />;
  }
  return (
    <PromptEditor
      key={editingPromptId}
      currentTemplateId={editingPromptId || PromptTemplate.AlgorithmOptimal}
      aiNotes={aiNotes}
      onCancel={onCancelEdit}
      placeholderContext={placeholderContext}
      onFixPlaceholder={onFixPlaceholder}
    />
  );
}
