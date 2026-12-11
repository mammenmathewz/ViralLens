"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api, ApiError, sessionChanged, type User } from "../lib/api";
const sessionKey = ["session"];
export function replaceSession(client: QueryClient, user: User | null) {
  sessionChanged();
  client.clear();
  client.setQueryData(sessionKey, user);
}
const Context = createContext<{
  user?: User | null;
  loading: boolean;
  error: boolean;
  refresh: () => void;
  change: (user: User | null) => void;
} | null>(null);
function Session({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: sessionKey,
    queryFn: async ({ signal }) => {
      let verified: User | null;
      try {
        verified = (await api<{ user: User }>("/auth/me", { signal })).user;
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e;
        verified = null;
      }
      signal.throwIfAborted();
      const previous = client.getQueryData<User | null>(sessionKey);
      if (previous && previous.id !== verified?.id) {
        sessionChanged();
        client.removeQueries({
          predicate: (q) => q.queryKey[0] !== sessionKey[0],
        });
      }
      return verified;
    },
    retry: false,
  });
  const change = useCallback(
    (user: User | null) => {
      replaceSession(client, user);
      if (typeof BroadcastChannel !== "undefined") {
        const ch = new BroadcastChannel("virallens-session");
        ch.postMessage("refresh");
        ch.close();
      }
    },
    [client],
  );
  useEffect(() => {
    const expired = () => change(null);
    window.addEventListener("session-expired", expired);
    const ch =
      typeof BroadcastChannel !== "undefined"
        ? new BroadcastChannel("virallens-session")
        : null;
    if (ch)
      ch.onmessage = () => {
        sessionChanged();
        client.clear();
        void client.resetQueries({ queryKey: sessionKey });
        void q.refetch();
      };
    return () => {
      window.removeEventListener("session-expired", expired);
      ch?.close();
    };
  }, [client, change, q.refetch]);
  return (
    <Context.Provider
      value={{
        user: q.data,
        loading: q.isPending,
        error: q.isError,
        refresh: q.refetch,
        change,
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: 0 },
          mutations: { retry: false },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <Session>{children}</Session>
    </QueryClientProvider>
  );
}
export function useSession() {
  return useContext(Context)!;
}
