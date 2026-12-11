import { WorkspaceGate } from "../../components/workspace";
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <WorkspaceGate />
      {children}
    </>
  );
}
