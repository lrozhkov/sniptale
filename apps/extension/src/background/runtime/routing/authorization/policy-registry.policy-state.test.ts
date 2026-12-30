import { expect, it } from 'vitest';

import { authorizationPolicyRegistry } from './policy-registry';
import { backgroundOwnedRouteInventory } from '../action-kernel/owned-route-inventory';
import { BACKGROUND_OWNED_POLICY_STATE_IDS } from './policy-registry.policy-state';
import {
  getPolicyStateDescriptor,
  hasPolicyStateDescriptor,
  policyStateRegistry,
} from '../../../routing-contracts/policy-state';

it('links authorization policy entries to known policy-state descriptors', () => {
  for (const entry of authorizationPolicyRegistry) {
    for (const policyStateId of entry.policyStateIds ?? []) {
      expect(hasPolicyStateDescriptor(policyStateId), `${entry.key}:${policyStateId}`).toBe(true);
    }
  }
});

it('requires capability-owning authorization policies to declare policy-state ids', () => {
  const capabilityPolicies = authorizationPolicyRegistry.filter(
    (entry) => entry.capabilityOwnerModule
  );

  expect(capabilityPolicies.length).toBeGreaterThan(0);
  expect(capabilityPolicies.every((entry) => (entry.policyStateIds?.length ?? 0) > 0)).toBe(true);
});

it('references policy-state ids with exactly one descriptor', () => {
  const descriptorCountById = new Map<string, number>();
  for (const descriptor of policyStateRegistry) {
    descriptorCountById.set(descriptor.id, (descriptorCountById.get(descriptor.id) ?? 0) + 1);
  }

  for (const entry of authorizationPolicyRegistry) {
    for (const policyStateId of entry.policyStateIds ?? []) {
      expect(descriptorCountById.get(policyStateId), `${entry.key}:${policyStateId}`).toBe(1);
    }
  }
});

it('includes annotation-fork route policy state in background-owned authorization state', () => {
  const annotationForkRoute = backgroundOwnedRouteInventory.find(
    (entry) => entry.handlerId === 'annotation-fork-session'
  );
  if (!annotationForkRoute) {
    throw new Error('Expected annotation fork route inventory entry');
  }
  const authorizedPolicyStateIds = new Set(BACKGROUND_OWNED_POLICY_STATE_IDS);
  const missingPolicyStateIds = annotationForkRoute.policyStateIds.filter(
    (policyStateId) => !authorizedPolicyStateIds.has(policyStateId)
  );

  expect(missingPolicyStateIds).toEqual([]);
});

it('binds the disposable Review selection policy to the sync product owner', () => {
  const route = backgroundOwnedRouteInventory.find((entry) => entry.handlerId === 'sync-product');
  expect(route?.policyStateIds).toEqual([
    'sync-connection-erasure-exclusion',
    'sync-review-selections',
  ]);
  expect(BACKGROUND_OWNED_POLICY_STATE_IDS).toContain('sync-review-selections');
  expect(getPolicyStateDescriptor('sync-review-selections')).toMatchObject({
    ownerModule: route?.ownerModule,
    authorityFamily: 'sync-product',
    stateClass: 'capability',
    storageClass: 'memory-only',
    restartClass: 'disposable-fail-closed',
    failClosedOnRestart: true,
    oneShot: false,
    requiresTtl: false,
  });
});
