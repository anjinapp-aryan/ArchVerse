import type { LLDBlueprint } from "../lldTypes";
import { apiGatewayBlueprint } from "./apiGatewayBlueprint";
import { cacheClusterBlueprint } from "./cacheClusterBlueprint";
import { databaseBlueprint } from "./databaseBlueprint";
import { loadBalancerBlueprint } from "./loadBalancerBlueprint";
import { messageBrokerBlueprint } from "./messageBrokerBlueprint";
import { microserviceBlueprint } from "./microserviceBlueprint";
import { requestRouterInternalsBlueprint } from "./requestRouterInternalsBlueprint";
import { workerPoolBlueprint } from "./workerPoolBlueprint";

/**
 * Raw declarative LLD blueprint definitions before catalog schema/hierarchy
 * validation. Callers outside the engine should consume validated entries via
 * `@/engine/lld/lldCatalog`.
 */
export const LLD_BLUEPRINTS: readonly LLDBlueprint[] = [
  apiGatewayBlueprint,
  loadBalancerBlueprint,
  microserviceBlueprint,
  cacheClusterBlueprint,
  messageBrokerBlueprint,
  databaseBlueprint,
  workerPoolBlueprint,
  requestRouterInternalsBlueprint,
];

export {
  apiGatewayBlueprint,
  cacheClusterBlueprint,
  databaseBlueprint,
  loadBalancerBlueprint,
  messageBrokerBlueprint,
  microserviceBlueprint,
  requestRouterInternalsBlueprint,
  workerPoolBlueprint,
};
