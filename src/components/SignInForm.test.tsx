import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../services/supabase', () => ({ signIn: vi.fn() }));
vi.mock('../services/authPersistence', async (orig) => ({ ...(await orig<object>()), afterSignIn: vi.fn() }));

import SignInForm from './SignInForm';

const noop = () => {};
const render = (notice?: string) =>
  renderToStaticMarkup(<SignInForm onSuccess={noop} onSwitchToSignUp={noop} onForgotPassword={noop} notice={notice} />);

beforeEach(() => localStorage.clear());

describe('SignInForm', () => {
  it('keep_signed_in_checked_by_default_and_password_not_prefilled', () => {
    localStorage.setItem('cracking_interview_remembered_password', 'hunter2-legacy');
    localStorage.setItem('cracking_interview_remembered_email', 'u@x.com');
    const html = render();
    expect(html).toContain('Keep me signed in');
    expect(html).not.toContain('Remember me');
    expect(html).toMatch(/<input type="checkbox"[^>]*checked=""/);
    expect(html).not.toContain('hunter2-legacy');
    expect(html).toContain('value="u@x.com"');
  });

  it('keep_signed_in_unchecked_when_user_turned_it_off', () => {
    localStorage.setItem('cracking_interview_keep_signed_in', 'false');
    expect(render()).not.toMatch(/<input type="checkbox"[^>]*checked=""/);
  });

  it('shows_restore_notice', () => {
    expect(render("Couldn't restore your session. Please sign in.")).toContain('restore your session');
  });
});
