import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { theme } from 'antd';
import {
  BLANK_PDF,
  getDefaultFont,
  pluginRegistry,
  type Plugin,
  type Schema,
  type SchemaForUI,
} from '@pdfme/common';
import AppContextProvider from '../../src/components/AppContextProvider';
import Renderer from '../../src/components/Renderer';
import { PluginsRegistry } from '../../src/contexts';

const schema = {
  id: 'cleanup-schema',
  name: 'cleanup',
  type: 'cleanupTest',
  position: { x: 0, y: 0 },
  width: 100,
  height: 20,
} as SchemaForUI;

test('Renderer uses and updates tokens from a custom theme algorithm', async () => {
  const plugin: Plugin<Schema> = {
    ui: ({ rootElement, theme: tokens }) => {
      rootElement.textContent = tokens.colorPrimary;
    },
    pdf: () => undefined,
    propPanel: { schema: {}, defaultSchema: schema },
  };
  const plugins = pluginRegistry({ cleanupTest: plugin });
  const font = getDefaultFont();
  const withPrimary = (colorPrimary: string) => {
    const algorithm: typeof theme.defaultAlgorithm = (seed) => ({
      ...theme.defaultAlgorithm(seed),
      colorPrimary,
    });
    return (
      <AppContextProvider
        font={font}
        lang="en"
        plugins={plugins}
        options={{ theme: { algorithm } }}
      >
        <Renderer
          basePdf={BLANK_PDF}
          schema={schema}
          value="value"
          outline=""
          mode="designer"
          scale={1}
        />
      </AppContextProvider>
    );
  };

  const { container, rerender } = render(withPrimary('#123456'));
  await waitFor(() => expect(container).toHaveTextContent('#123456'));
  rerender(withPrimary('#654321'));
  await waitFor(() => expect(container).toHaveTextContent('#654321'));
});

test('Renderer dispatches beforeRemove before rerender and unmount cleanup', async () => {
  const beforeRemove = vi.fn();
  const cleanupPlugin: Plugin<Schema> = {
    ui: ({ rootElement, value }) => {
      rootElement.textContent = value;
      rootElement.addEventListener('beforeRemove', () => beforeRemove(value), { once: true });
    },
    pdf: () => undefined,
    propPanel: {
      schema: {},
      defaultSchema: {
        name: 'cleanup',
        type: 'cleanupTest',
        position: { x: 0, y: 0 },
        width: 100,
        height: 20,
      },
    },
  };

  const { container, rerender, unmount } = render(
    <PluginsRegistry.Provider value={pluginRegistry({ cleanupTest: cleanupPlugin })}>
      <Renderer
        basePdf={BLANK_PDF}
        schema={schema}
        value="first"
        outline=""
        mode="viewer"
        scale={1}
      />
    </PluginsRegistry.Provider>,
  );

  await waitFor(() => {
    expect(container.querySelector('[data-pdfme-render-ready="true"]')).toBeInTheDocument();
  });

  rerender(
    <PluginsRegistry.Provider value={pluginRegistry({ cleanupTest: cleanupPlugin })}>
      <Renderer
        basePdf={BLANK_PDF}
        schema={schema}
        value="second"
        outline=""
        mode="viewer"
        scale={1}
      />
    </PluginsRegistry.Provider>,
  );

  await waitFor(() => {
    expect(beforeRemove).toHaveBeenCalledWith('first');
  });

  unmount();

  expect(beforeRemove).toHaveBeenCalledWith('second');
});
