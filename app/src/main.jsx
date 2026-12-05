import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App.jsx';
import { LoadError } from './components/ui.jsx';

/** Last resort when the app itself fails, such as a page that cannot load even after a reload: never a blank page. */
class AppErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { failed: false }; }
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <main id="main" className="shell"><LoadError what="Scholars Records" onRetry={() => window.location.reload()} /></main>;
  }
}

createRoot(document.getElementById('root')).render(<AppErrorBoundary><App /></AppErrorBoundary>);
