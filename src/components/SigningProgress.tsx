import React from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';

export interface SigningStepState {
  id: string;
  label: string;
  status: 'pending' | 'active' | 'done' | 'error';
  detail?: string;
}

export const SigningProgress: React.FC<{
  steps: SigningStepState[];
  overallProgress: number;
}> = ({ steps, overallProgress }) => {
  return (
    <div className="rounded-3xl liquid-glass-surface p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-white">Signing Pipeline</h3>
        <span className="text-xs font-mono-tabular text-[#A5A1AD]">{overallProgress}%</span>
      </div>

      <div className="h-1.5 rounded-full bg-[#1B1922] overflow-hidden">
        <div
          className="h-full orbis-gradient transition-all duration-300"
          style={{ width: `${overallProgress}%` }}
        />
      </div>

      <ul className="space-y-3">
        {steps.map((step) => (
          <li key={step.id} className="flex items-start gap-3 text-xs">
            {step.status === 'done' ? (
              <CheckCircle2 className="w-4 h-4 text-[#36D399] shrink-0 mt-0.5" />
            ) : step.status === 'active' ? (
              <Loader2 className="w-4 h-4 text-[#FF8738] animate-spin shrink-0 mt-0.5" />
            ) : step.status === 'error' ? (
              <XCircle className="w-4 h-4 text-[#FF5555] shrink-0 mt-0.5" />
            ) : (
              <span className="w-4 h-4 rounded-full bg-[#1B1922] shrink-0 mt-0.5" />
            )}
            <div className="min-w-0 flex-1">
              <p
                className={`font-medium ${
                  step.status === 'error'
                    ? 'text-[#FF5555]'
                    : step.status === 'done'
                      ? 'text-white'
                      : 'text-[#A5A1AD]'
                }`}
              >
                {step.label}
              </p>
              {step.detail && (
                <p className="text-[#A5A1AD] mt-0.5 leading-relaxed">{step.detail}</p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
};
