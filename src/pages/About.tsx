import { useShortcuts } from '../context/ShortcutsContext';
import './About.css';

const resources = [
  { label: 'GitHub repository', href: 'https://github.com/kunalkandepatil/opensuite' },
  { label: 'Join Discord', href: 'https://discord.gg/W8wTjESM3t' },
];

export function About() {
  const { openShortcuts } = useShortcuts();
  const modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

  return (
    <div className="about-page">
      <div className="settings-page-wrapper">
        <div className="workflow-page-header">
          <h1 className="workflow-title-large">ABOUT</h1>
          <p className="workflow-subheading">Your daily workflow, <strong>simplified.</strong></p>
        </div>

        <div className="settings-grid">
          <div className="settings-column">
            <section className="settings-card">
              <h2 className="settings-card-header">About</h2>
              <p>OpenSuite brings everyday tools for documents and images together in your browser. You can turn notes into a PDF, combine scans, or convert images to WebP.</p>
              <p>Our goal is to make these tasks simple and accessible to everyone. We build OpenSuite in the open so anyone can see how the tools work, suggest improvements, and help shape what comes next.</p>
            </section>

          </div>

          <div className="settings-column">
            <section className="settings-card">
              <h2 className="settings-card-header">Privacy</h2>
              <p>Your files stay on your device. OpenSuite processes them in your browser without uploading them to a server.</p>
            </section>

            <section className="settings-card">
              <h2 className="settings-card-header">Resources &amp; shortcuts</h2>
              <div className="about-links">
                <button type="button" onClick={openShortcuts}>
                  Keyboard shortcuts<kbd>{modifier} /</kbd>
                </button>
                {resources.map(({ label, href }) => (
                  <a key={href} href={href} target="_blank" rel="noopener noreferrer">
                    {label}
                  </a>
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
