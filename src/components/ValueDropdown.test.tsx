import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ValueDropdown from './ValueDropdown';

const noop = () => {};
const accept = () => null;

function render(readOnlyValues: boolean) {
  return renderToStaticMarkup(
    <ValueDropdown
      values={['Auto-detect (Multilingual)', 'Spanish']}
      current="Spanish"
      maxValues={50}
      startOpen
      readOnlyValues={readOnlyValues}
      onSelect={noop}
      onAdd={accept}
      onRename={accept}
      onRemove={noop}
    />,
  );
}

describe('ValueDropdown', () => {
  it('value_dropdown_shows_edit_controls_by_default', () => {
    const html = render(false);
    expect(html).toContain('Spanish');
    expect(html).toContain('ui-icon-edit');
    expect(html).toContain('ui-icon-close');
    expect(html).toContain('Add value');
  });

  it('value_dropdown_read_only_hides_edit_controls', () => {
    const html = render(true);
    expect(html).toContain('Auto-detect (Multilingual)');
    expect(html).toContain('Spanish');
    expect(html).not.toContain('ui-icon-edit');
    expect(html).not.toContain('ui-icon-close');
    expect(html).not.toContain('Add value');
  });
});
