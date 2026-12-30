import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import PrivacyPolicyPage from '../page';

vi.mock('next/navigation', () => ({
  usePathname: () => '/privacy',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

describe('PrivacyPolicyPage', () => {
  it('discloses Vercel Web Analytics and Speed Insights as cookieless and aggregated', () => {
    render(<PrivacyPolicyPage />);

    expect(screen.getByText(/Vercel Web Analytics & Speed Insights/i)).toBeTruthy();
    expect(screen.getByText(/cookieless and aggregated/i)).toBeTruthy();
    expect(screen.getByText(/Core Web Vitals telemetry/i)).toBeTruthy();

    const policyLink = screen.getByRole('link', { name: /Vercel Privacy Policy/i });
    expect(policyLink.getAttribute('href')).toBe('https://vercel.com/legal/privacy-policy');
    expect(policyLink.getAttribute('rel')).toContain('noopener');

    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const tocBtn = screen.getByRole('button', { name: /4\. Third-Party Services/i });
    tocBtn.click();
    expect(scrollToSpy).toHaveBeenCalled();
    scrollToSpy.mockRestore();
  });
});
