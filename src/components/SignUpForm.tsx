import Icon from './Icon';
/**
 * SignUpForm - Email/password sign up component
 */

import { useEffect, useState } from 'react';
import { signUp } from '../services/supabase';
import { ModelConfig, loadCachedModels, fetchRemoteModelConfig, allowsAllDomains } from '../services/modelConfig';

interface SignUpFormProps {
  onSuccess: () => void;
  onSwitchToSignIn: () => void;
}

export default function SignUpForm({ onSuccess, onSwitchToSignIn }: SignUpFormProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<ModelConfig | null>(loadCachedModels);

  useEffect(() => {
    let cancelled = false;
    fetchRemoteModelConfig().then(fresh => {
      if (!cancelled && fresh) setConfig(fresh);
    });
    return () => { cancelled = true; };
  }, []);

  const validateForm = (): boolean => {
    if (password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return false;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return false;
    }
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!validateForm()) {
      return;
    }

    setIsLoading(true);

    const { error: signUpError } = await signUp(email, password);

    setIsLoading(false);

    if (signUpError) {
      // Map common errors to user-friendly messages
      if (signUpError.includes('already registered')) {
        setError('This email is already registered. Try signing in instead.');
      } else if (signUpError.includes('valid email')) {
        setError('Please enter a valid email address.');
      } else {
        setError(signUpError);
      }
    } else {
      onSuccess();
    }
  };

  return (
    <form className="auth-form" onSubmit={handleSubmit}>
      <h2>Create Account</h2>

      {error && <p className="auth-message error">{error}</p>}

      <div className="form-group">
        <label htmlFor="email">Email</label>
        <input
          id="email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          required
          autoFocus
          autoComplete="email"
        />
      </div>

      <div className="form-group">
        <label htmlFor="password">Password</label>
        <div className="password-input-wrapper">
          <input
            id="password"
            type={showPassword ? 'text' : 'password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="At least 6 characters"
            required
            minLength={6}
            autoComplete="new-password"
          />
          <button
            type="button"
            className="password-toggle-btn"
            onClick={() => setShowPassword(v => !v)}
            tabIndex={-1}
            title={showPassword ? 'Hide password' : 'Show password'}
          >
            <Icon name={showPassword ? "eyeOff" : "eye"} size={18} />
          </button>
        </div>
      </div>

      <div className="form-group">
        <label htmlFor="confirmPassword">Confirm Password</label>
        <div className="password-input-wrapper">
          <input
            id="confirmPassword"
            type={showConfirmPassword ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="••••••••"
            required
            autoComplete="new-password"
          />
          <button
            type="button"
            className="password-toggle-btn"
            onClick={() => setShowConfirmPassword(v => !v)}
            tabIndex={-1}
            title={showConfirmPassword ? 'Hide password' : 'Show password'}
          >
            <Icon name={showConfirmPassword ? "eyeOff" : "eye"} size={18} />
          </button>
        </div>
      </div>

      <button type="submit" className="auth-button primary" disabled={isLoading}>
        {isLoading ? 'Creating Account...' : 'Create Account'}
      </button>

      <div className="auth-divider">
        <span>Already have an account?</span>
      </div>

      <button
        type="button"
        className="auth-button secondary"
        onClick={onSwitchToSignIn}
      >
        Sign In
      </button>

      <div className="signup-benefits">
        <p style={{ fontSize: '12px', lineHeight: '1.6', color: '#666', margin: '0 0 8px 0' }}>
          <strong>Free users:</strong> {config ? `${config.free_call_limit} free AI calls` : 'Free AI calls'}, {!config ? 'Limited sites' : allowsAllDomains(config) ? 'Any website' : `Limited sites (${config.free_allowed_domains.join(', ')})`}, Free-tier AI model, Chrome tab text & screenshot capture
        </p>
        <p style={{ fontSize: '12px', lineHeight: '1.6', color: '#666', margin: 0 }}>
          <strong>Upgrade to Pro:</strong> Stealth mode, {config ? `${config.pro_request_limit} calls/month` : 'Monthly AI calls'}, Premium AI models & Verbal interviews
        </p>
      </div>
    </form>
  );
}





