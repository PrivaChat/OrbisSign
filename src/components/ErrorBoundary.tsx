import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

import { formatFriendlyError } from '../utils/errorFormat';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const friendly = formatFriendlyError(error, 'api');
    return { hasError: true, message: friendly.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#09090D] text-white flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-3xl liquid-glass-modal p-7 text-center">
            <div className="w-14 h-14 rounded-2xl bg-[#FF5555]/15 text-[#FF5555] flex items-center justify-center mx-auto mb-5">
              <AlertTriangle className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-semibold text-white mb-2">Something went wrong</h1>
            <p className="text-sm text-[#A5A1AD] leading-relaxed mb-6 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full h-11 rounded-2xl orbis-gradient text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reload ORBIS SIGN</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
