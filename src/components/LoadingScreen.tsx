import React from 'react';
import { motion } from 'motion/react';
import { OrbisMark } from './OrbisMark';

export const LoadingScreen: React.FC<{ label?: string }> = ({
  label = 'Securing workspace...',
}) => {
  return (
    <div className="min-h-screen liquid-glass-backdrop text-white flex flex-col items-center justify-center p-6">
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="rounded-3xl liquid-glass-surface px-10 py-9 flex flex-col items-center text-center"
      >
        <div className="relative mb-6">
          <OrbisMark size={72} />
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">ORBIS SIGN</h1>
        <p className="mt-2 text-sm text-[#A5A1AD]">{label}</p>
        <div className="mt-6 w-44 h-1.5 rounded-full bg-[#1B1922] overflow-hidden">
          <motion.div
            className="h-full w-1/2 rounded-full orbis-gradient"
            animate={{ x: ['-100%', '200%'] }}
            transition={{ repeat: Infinity, duration: 1.25, ease: 'easeInOut' }}
          />
        </div>
      </motion.div>
    </div>
  );
};
