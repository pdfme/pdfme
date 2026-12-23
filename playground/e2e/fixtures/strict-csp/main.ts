import type { Template } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import { line, text } from '@pdfme/schemas';
import { Designer, Form, Viewer } from '@pdfme/ui';

const plugins = { text, line };
const field = { ...text.propPanel.defaultSchema, width: 80, height: 12 };
const template: Template = {
  basePdf: { width: 210, height: 297, padding: [10, 10, 10, 10] },
  schemas: [
    [
      { ...field, name: 'editable', required: true, position: { x: 20, y: 20 } },
      { ...field, name: 'readOnly', readOnly: true, position: { x: 20, y: 40 } },
      { ...line.propPanel.defaultSchema, name: 'rule', width: 80, position: { x: 20, y: 60 } },
    ],
  ],
};
const inputs = [{ editable: 'hello' }];
const domContainer = document.getElementById('app') as HTMLDivElement;

let ui: Designer | Form | Viewer = new Designer({ domContainer, template, plugins });

const fixture = {
  getTemplate: () => ui.getTemplate(),
  getInputs: () => (ui instanceof Form ? ui.getInputs() : []),
  showForm: () => {
    ui.destroy();
    ui = new Form({ domContainer, template, inputs, plugins });
  },
  showViewer: () => {
    ui.destroy();
    ui = new Viewer({ domContainer, template, inputs, plugins });
  },
  rejectInvalidTemplate: () => {
    const invalid = structuredClone(template);
    Object.assign(invalid.schemas[0][0], { width: 'wide' });
    try {
      ui.updateTemplate(invalid);
      return 'accepted';
    } catch (error) {
      return String(error);
    }
  },
  generatePdf: async () => {
    const pdf = await generate({ template, inputs, plugins });
    return new TextDecoder('latin1').decode(pdf.slice(0, 5));
  },
  canEval: () => {
    try {
      return Boolean(new Function('return true')());
    } catch {
      return false;
    }
  },
};

export type StrictCspFixture = typeof fixture;

Object.assign(window, { fixture });
