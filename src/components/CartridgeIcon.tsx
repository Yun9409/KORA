import React from 'react';
import {
  BookOpen,
  Box,
  Gamepad2,
  Globe,
  ImagePlus,
  Languages,
  Layers,
  MessageSquare,
  Sparkles,
  Terminal,
  Users,
  Wand2,
} from 'lucide-react';
import type { CartridgeIconKey } from '../types/cartridge';

interface CartridgeIconProps {
  icon: CartridgeIconKey;
  className?: string;
}

export const CartridgeIcon: React.FC<CartridgeIconProps> = ({
  icon,
  className = 'w-5 h-5',
}) => {
  switch (icon) {
    case 'layers':
      return <Layers className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    case 'image':
      return <ImagePlus className={className} />;
    case 'message':
      return <MessageSquare className={className} />;
    case 'users':
      return <Users className={className} />;
    case 'constellation':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={className}
          aria-hidden="true"
        >
          <path d="M5 17 10.5 9.5 16 13.5 19.5 6" />
          <path d="M10.5 9.5 14 5" opacity="0.65" />
          <circle cx="5" cy="17" r="2" fill="currentColor" stroke="none" />
          <circle cx="10.5" cy="9.5" r="2.2" fill="currentColor" stroke="none" />
          <circle cx="16" cy="13.5" r="1.8" fill="currentColor" stroke="none" />
          <circle cx="19.5" cy="6" r="2" fill="currentColor" stroke="none" />
          <circle cx="14" cy="5" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'globe':
      return <Globe className={className} />;
    case 'book':
      return <BookOpen className={className} />;
    case 'terminal':
      return <Terminal className={className} />;
    case 'wand':
      return <Wand2 className={className} />;
    case 'gamepad':
      return <Gamepad2 className={className} />;
    case 'languages':
      return <Languages className={className} />;
    case 'box':
    default:
      return <Box className={className} />;
  }
};
