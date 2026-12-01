import type { ComponentProps } from 'react';
import PromptEditor from '../PromptEditor';
import PromptListView from '../PromptListView';
import { PromptTemplate } from '../../services/prompts';

interface Props {
  mode: 'list' | 'edit';
  /** Remount key for the list (changes after a prompt sync so the list re-reads storage). */
  listKey: string;
  editingPromptId: string | null;
  listProps: ComponentProps<typeof PromptListView>;
  aiNotes: string[] | undefined;
  onCancelEdit: () => void;
}

export default function PromptsSettingsTab({ mode, listKey, editingPromptId, listProps, aiNotes, onCancelEdit }: Props) {
  if (mode === 'list') {
    return <PromptListView key={listKey} {...listProps} />;
  }
  return (
    <PromptEditor
      key={editingPromptId}
      currentTemplateId={editingPromptId || PromptTemplate.AlgorithmOptimal}
      aiNotes={aiNotes}
      onCancel={onCancelEdit}
    />
  );
}
