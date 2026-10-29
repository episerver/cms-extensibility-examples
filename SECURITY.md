# Security Policy

## Reporting a vulnerability

Please do not report security issues in public GitHub issues or pull requests.

Use GitHub's private vulnerability reporting (the **Security** tab, then **Report a vulnerability**), or email support@optimizely.com with the subject "Security: cms-extensibility-examples".

Include the affected example, steps to reproduce and the potential impact. We will acknowledge your report and keep you updated on the fix.

## Scope

This repository contains sample code for building Optimizely CMS UI extensions as OCP apps. The CMS UI extension SDK is in beta. Samples are provided as starting points, so review and harden them before using them in production.

## Handling credentials

- Never commit API keys, tokens or service-account files.
- Enter settings in the app settings form, not in committed files or environment variables.
- Rotate any credential you suspect was exposed.
