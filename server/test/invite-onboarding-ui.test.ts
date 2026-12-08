import { test } from 'node:test';
import assert from 'node:assert/strict';
import { postLoginDestination, ROUTES } from '../../src/lib/routes.ts';

test('postLoginDestination: creator tanpa organisasi dan belum dismiss diarahkan ke /onboarding', () => {
  assert.equal(
    postLoginDestination({ role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null }),
    ROUTES.onboarding,
  );
  assert.equal(
    postLoginDestination(
      { role: 'creator', organization_id: null, invite_onboarding_dismissed_at: null },
      '/creator/surveys/s_demo1/edit',
    ),
    '/onboarding?next=%2Fcreator%2Fsurveys%2Fs_demo1%2Fedit',
  );
  // next tidak sah atau mengarah ke /onboarding sendiri tidak boleh ikut terbawa (cegah loop & open redirect)
  assert.equal(
    postLoginDestination({ role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null }, '/onboarding'),
    ROUTES.onboarding,
  );
  assert.equal(
    postLoginDestination({ role: 'creator', organizationId: null, inviteOnboardingDismissedAt: null }, '//evil.com'),
    ROUTES.onboarding,
  );
});

test('postLoginDestination: creator yang sudah dismiss atau sudah berorganisasi langsung ke next atau /creator', () => {
  assert.equal(
    postLoginDestination({
      role: 'creator',
      organizationId: null,
      inviteOnboardingDismissedAt: '2026-12-09T00:00:00.000Z',
    }),
    ROUTES.creator,
  );
  assert.equal(
    postLoginDestination(
      {
        role: 'creator',
        organizationId: null,
        inviteOnboardingDismissedAt: '2026-12-09T00:00:00.000Z',
      },
      '/creator/surveys/s_demo1/results',
    ),
    '/creator/surveys/s_demo1/results',
  );
  assert.equal(
    postLoginDestination({
      role: 'creator',
      organizationId: 'org_sma',
      inviteOnboardingDismissedAt: null,
    }),
    ROUTES.creator,
  );
  assert.equal(
    postLoginDestination(
      {
        role: 'creator',
        organization_id: 'org_sma',
        invite_onboarding_dismissed_at: null,
      },
      '/creator/surveys/s_demo1/edit',
    ),
    '/creator/surveys/s_demo1/edit',
  );
});

test('postLoginDestination: org_admin, super_admin, dan admin tidak pernah diarahkan ke /onboarding', () => {
  assert.equal(
    postLoginDestination({ role: 'org_admin', organizationId: null, inviteOnboardingDismissedAt: null }),
    ROUTES.adminOrg,
  );
  assert.equal(
    postLoginDestination({ role: 'org_admin', organizationId: 'org_sma', inviteOnboardingDismissedAt: null }, '/creator/org'),
    '/creator/org',
  );
  assert.equal(
    postLoginDestination({ role: 'super_admin', organizationId: null, inviteOnboardingDismissedAt: null }),
    ROUTES.admin,
  );
  assert.equal(
    postLoginDestination({ role: 'admin', organizationId: null, inviteOnboardingDismissedAt: null }, '/admin/accounts'),
    '/admin/accounts',
  );
});
