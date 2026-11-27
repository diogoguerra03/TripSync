// Only what the DOM test helper uses; avoids adding @types/react-dom for it.
declare module 'react-dom/client' {
  export type Root = {
    render(node: import('react').ReactNode): void;
    unmount(): void;
  };
  export function createRoot(container: Element): Root;
}
