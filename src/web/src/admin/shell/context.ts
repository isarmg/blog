import { createContext, useContext } from "react";
import type { AdministratorApiClient } from "../../api/administrator-client";
import type { AdministratorSessionController } from "../../api/administrator-session";

type ApplicationContext = {
  client: AdministratorApiClient;
  session: NonNullable<AdministratorSessionController["session"]>;
  notify(message: string): void;
  accountUpdated(): void;
};
export const AdminApplicationContext = createContext<ApplicationContext | null>(null);
export function useAdminApplication(): ApplicationContext {
  const context = useContext(AdminApplicationContext);
  if (!context) throw new Error("Administration pages require an active administrator session");
  return context;
}
