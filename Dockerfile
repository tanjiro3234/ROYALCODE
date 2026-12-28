FROM ghcr.io/anomalyco/opencode:2.6.7
# ROYALCODE web — based on OpenCode (MIT License, anomalyco/opencode)
# Not affiliated with OpenCode/Anomaly.
ENV HOME=/tmp
WORKDIR /tmp
ENTRYPOINT ["sh", "-c", "exec opencode serve --hostname 0.0.0.0 --port ${PORT:-4096}"]
