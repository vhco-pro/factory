# Factory staging on Fedora

Build the candidate from a clean archive of the exact reviewed commit with `sh scripts/build-candidate.sh "$revision"`. Record the resulting image ID. Put `factory-stage.container` in the rootless user's Quadlet directory and add `factory-stage.container.d/10-image.conf` containing a `[Container]` section and `Image=localhost/factory-stage:$revision`, with the full commit substituted. Keep the environment file outside the source tree. Set `FACTORY_ORIGIN` to the exact private HTTPS staging origin and `FACTORY_LEDGER` to an approved public workstream issue. The staging unit exposes the app to its HTTPS proxy over loopback only.

Pass a private output directory as the second argument to preserve an OCI archive of the built image and its SHA-256 checksum. Verify the checksum before recovering that image on a machine without registry access.

Load the unit with `systemctl --user daemon-reload` and start `factory-stage.service`. Use the existing tailnet-only proxy or a distinct Tailscale Serve HTTPS port. Verify health, trusted HTTPS and the live report from another device. Close and recreate that staging service to verify restart while leaving the production route in place. Record the previous image ID and environment before replacing an existing stage. Its rollback is to restore that image selection and restart the staging unit.

The public-ledger preview starts without deployment credentials. The separate private-report API requires owner, viewer and publisher configuration. Device enrollment, exact decision delivery and the production cutover have separate gates.
