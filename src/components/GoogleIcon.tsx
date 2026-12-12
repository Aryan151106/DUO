import React from 'react';

import {
  Plus, ArrowLeft, ArrowDown, ArrowRight, Paperclip, Sparkles, Moon, Zap, CalendarDays, PhoneOff, Phone, MessageCircle, CircleCheck, Check, X, Trash2, Download, GripVertical, Pencil, Trophy, CircleAlert, ChevronUp, ChevronDown, SwitchCamera, Minimize, Maximize, AudioLines, Users, Info, Sun, Lock, LogOut, BookOpen, MicOff, Mic, Film, Maximize2, ExternalLink, Pause, User, PictureInPicture2, Expand, Play, LoaderCircle, RefreshCw, RotateCcw, Clock, ScreenShare, Send, Smartphone, Gamepad2, Star, ScreenShareOff, SlidersHorizontal, ShieldCheck, VideoOff, Video, VolumeX, Volume2, Image, Palette, type LucideIcon,
} from 'lucide-react';

export interface GoogleIconProps extends React.HTMLAttributes<HTMLSpanElement> {
  name: string;
  size?: number | string;
  filled?: boolean;
  weight?: number;
  className?: string;
}

// Keep the existing symbol names at call sites, including media controls.
const symbols: Record<string, LucideIcon> = {
  add: Plus,
  arrow_back: ArrowLeft,
  arrow_downward: ArrowDown,
  arrow_forward: ArrowRight,
  attach_file: Paperclip,
  auto_awesome: Sparkles,
  bedtime: Moon,
  bolt: Zap,
  calendar_month: CalendarDays,
  call_end: PhoneOff,
  call: Phone,
  chat: MessageCircle,
  check_circle: CircleCheck,
  check: Check,
  close: X,
  dark_mode: Moon,
  delete: Trash2,
  download: Download,
  drag_indicator: GripVertical,
  edit: Pencil,
  emoji_events: Trophy,
  error: CircleAlert,
  expand_less: ChevronUp,
  expand_more: ChevronDown,
  flip_camera_ios: SwitchCamera,
  fullscreen_exit: Minimize,
  fullscreen: Maximize,
  graphic_eq: AudioLines,
  group: Users,
  info: Info,
  light_mode: Sun,
  lock: Lock,
  logout: LogOut,
  menu_book: BookOpen,
  mic_off: MicOff,
  mic: Mic,
  movie: Film,
  open_in_full: Maximize2,
  open_in_new: ExternalLink,
  pause: Pause,
  person: User,
  picture_in_picture_alt: PictureInPicture2,
  pip_exit: Expand,
  play_arrow: Play,
  progress_activity: LoaderCircle,
  refresh: RefreshCw,
  replay: RotateCcw,
  restart_alt: RotateCcw,
  schedule: Clock,
  screen_share: ScreenShare,
  send: Send,
  smartphone: Smartphone,
  sports_esports: Gamepad2,
  star: Star,
  stop_screen_share: ScreenShareOff,
  sync: RefreshCw,
  tune: SlidersHorizontal,
  verified_user: ShieldCheck,
  videocam_off: VideoOff,
  videocam: Video,
  volume_off: VolumeX,
  volume_up: Volume2,
  image: Image,
  palette: Palette,
};

export const GoogleIcon: React.FC<GoogleIconProps> = ({
  name, size = 24, filled = false, weight = 400, className = '', style, ...rest
}) => {
  const Icon = symbols[name] ?? CircleAlert;
  return (
    <span aria-hidden="true" className={className} style={{ lineHeight: 0, ...style }} {...rest}>
      <Icon size={size} strokeWidth={weight / 200} fill={filled ? 'currentColor' : 'none'}
        style={{ display: 'inline-block', verticalAlign: 'middle' }} />
    </span>
  );
};
