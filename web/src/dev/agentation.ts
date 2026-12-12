import { Agentation, type AgentationProps } from 'agentation';
import { createElement, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';

let root: Root | null = null;

/**
 * Mounts Agentation's floating visual-feedback toolbar once on a persistent body host.
 * Kept strictly dev/Storybook-only so production builds remain zero-framework.
 */
export function mountAgentation(overrides?: Partial<AgentationProps>): void {
  if (typeof document === 'undefined') return;
  let host = document.getElementById('agentation-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'agentation-host';
    document.body.appendChild(host);
  }
  if (!root) {
    root = createRoot(host);
  }

  const endpoint = overrides?.endpoint ?? import.meta.env.VITE_AGENTATION_ENDPOINT;

  const props: AgentationProps = {
    appName: 'Vector Void',
    useHashLocation: true,
    copyToClipboard: true,
    identifyingAttributes: ['data-testid', 'data-action', 'data-tab', 'data-i18n', 'id'],
    ...overrides,
    ...(endpoint ? { endpoint } : {}),
  };

  root.render(createElement(Agentation as ComponentType<AgentationProps>, props));
}
