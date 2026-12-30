'use client';

import React from 'react';
import s from './GradientButton.module.css';
import { Button, ButtonProps } from '@mantine/core';
import { useTheme } from '../providers';

interface GradientButtonProps extends Omit<ButtonProps, 'variant'> {
  variant?: 'primary' | 'outline' | 'ghost';
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  onClick?: (e?: React.MouseEvent) => void;
}

const GradientButton: React.FC<GradientButtonProps> = ({
  children,
  variant = 'primary',
  leftIcon,
  rightIcon,
  className = '',
  ...props
}) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const getVariantStyles = (): React.CSSProperties => {
    switch (variant) {
      case 'primary':
        return {
          background: 'linear-gradient(135deg, #113562 0%, #3db6e0 100%)',
          border: 'none',
          color: 'white',
          position: 'relative',
          overflow: 'hidden',
        };
      case 'outline':
        return isDark
          ? {
              background: 'rgba(94, 179, 232, 0.08)',
              border: '1px solid rgba(126, 200, 239, 0.45)',
              color: '#9dd4f5',
            }
          : {
              background: 'transparent',
              border: '1px solid #113562',
              color: '#113562',
            };
      case 'ghost':
        return isDark
          ? {
              background: 'transparent',
              border: 'none',
              color: '#9dd4f5',
            }
          : {
              background: 'transparent',
              border: 'none',
              color: '#113562',
            };
      default:
        return {};
    }
  };

  return (
    <>
      <Button
        {...props}
        className={`${s.button} ${s[variant] ?? ''} ${isDark ? s.dark : ''} ${className}`}
        style={{
          ...getVariantStyles(),
          transition: 'all 0.3s ease',
          fontWeight: 'max(500, var(--fw-body, 400))',
        }}
        leftSection={leftIcon}
        rightSection={rightIcon}
      >
        {children}
      </Button>
    </>
  );
};

export default GradientButton;
