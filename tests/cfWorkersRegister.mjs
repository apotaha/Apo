import { register } from 'node:module';

const loaderSource = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'cloudflare:workers') {
    return { shortCircuit: true, url: 'cloudflare-workers-mock://index' };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url === 'cloudflare-workers-mock://index') {
    return {
      shortCircuit: true,
      format: 'module',
      source: \`
        export class DurableObject {
          constructor(ctx, env) {
            this.ctx = ctx;
            this.env = env;
          }
        }
        export class WorkflowEntrypoint {
          constructor(ctx, env) {
            this.ctx = ctx;
            this.env = env;
          }
        }
      \`,
    };
  }
  return nextLoad(url, context);
}
`;

register(`data:text/javascript;base64,${Buffer.from(loaderSource, 'utf8').toString('base64')}`);
