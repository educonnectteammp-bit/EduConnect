/** The website's icons (Lucide), as white pictures coloured here. See scripts/icons.mjs. */
import { Image } from 'react-native';
import { iconFiles, type IconName } from './iconFiles';

export type { IconName };

/** Decorative: the text beside it, or the button around it, says what it means. */
export function Icon({ name, size = 20, color }: { name: IconName; size?: number; color: string }) {
  return (
    <Image
      source={iconFiles[name]}
      tintColor={color}
      fadeDuration={0}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{ width: size, height: size, flexShrink: 0 }}
    />
  );
}
