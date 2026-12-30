import {
  Bot, Braces, Camera, ChartColumn, Check, Clock, CodeXml, Copy, CreditCard, Ellipsis, ExternalLink,
  Eye, EyeOff, FileText, Gift, Headphones, Info, KeyRound, Keyboard, Lock, LogOut,
  Mail, Mic, Monitor, Move, Network, Pencil, Plus, RefreshCw, Settings, ShieldCheck, Upload,
  Sparkles, Square, Target, TextSelect, Trash2, TriangleAlert, User, X,
} from 'lucide-react';

// Use named imports so the bundle only includes icons used by the app.
const icons = {
  user: User, bot: Bot, file: FileText, keyboard: Keyboard, display: Monitor,
  settings: Settings, camera: Camera, selection: TextSelect, headphones: Headphones,
  mic: Mic, stop: Square, refresh: RefreshCw, copy: Copy, edit: Pencil, trash: Trash2,
  close: X, check: Check, info: Info, alert: TriangleAlert, key: KeyRound, lock: Lock,
  usage: ChartColumn, gift: Gift, spark: Sparkles, card: CreditCard, exit: LogOut,
  link: ExternalLink, clock: Clock, eye: Eye, eyeOff: EyeOff, mail: Mail, code: CodeXml,
  diagram: Network, target: Target, move: Move, shield: ShieldCheck,
  more: Ellipsis, plus: Plus, upload: Upload, variables: Braces,
};

export type IconName = keyof typeof icons;

export default function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const Glyph = icons[name];
  return <Glyph className={`ui-icon ui-icon-${name}`} size={size} strokeWidth={1.8} aria-hidden="true" />;
}
