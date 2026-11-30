import React from 'react';
import {
  BookOpen,
  Box,
  Globe,
  ImagePlus,
  Layers,
  MessageSquare,
  Sparkles,
  Terminal,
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
    case 'globe':
      return <Globe className={className} />;
    case 'book':
      return <BookOpen className={className} />;
    case 'terminal':
      return <Terminal className={className} />;
    case 'wand':
      return <Wand2 className={className} />;
    case 'box':
    default:
      return <Box className={className} />;
  }
};
