'use client';

import React from 'react';
import s from './GlassCard.module.css';
import { Paper } from '@mantine/core';

interface GlassCardProps {
  children: React.ReactNode;
  className?: string;
  hoverable?: boolean;
  interactive?: boolean;
  onClick?: () => void;
  padding?: 'sm' | 'md' | 'lg' | 'xl';
}

const GlassCard: React.FC<GlassCardProps> = ({
  children,
  className = '',
  hoverable = false,
  interactive = false,
  onClick,
  padding = 'lg',
}) => {
  const paddingMap = {
    sm: '16px',
    md: '20px',
    lg: '24px',
    xl: '32px',
  };

  return (
    <>
      <Paper
        shadow='xl'
        radius='lg'
        withBorder
        className={`${s.card} ${hoverable ? s.hoverable : ''} ${interactive ? s.interactive : ''} ${className}`}
        onClick={onClick}
        style={{
          padding: paddingMap[padding],
          transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
          position: 'relative',
          overflow: 'hidden',
          cursor: interactive ? 'pointer' : 'default',
        }}
      >
        {children}
      </Paper>
    </>
  );
};

export default GlassCard;
