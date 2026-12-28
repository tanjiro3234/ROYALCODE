FROM ghcr.io/anomalyco/opencode:2.6.7
# ROYALCODE web — based on OpenCode (MIT License, anomalyco/opencode)
# Not affiliated with OpenCode/Anomaly.
# Wrapper adds a same-origin zip/file upload page (/royal-upload) via a
# small Python reverse proxy; OpenCode itself runs on 127.0.0.1:4096.
RUN apk add --no-cache python3
COPY royal_proxy.py /royal_proxy.py
ENV HOME=/tmp \
    ROYAL_START_OPENCODE=1 \
    ROYAL_UPLOAD_ROOT=/tmp/royal-uploads
WORKDIR /tmp
ENTRYPOINT ["python3", "/royal_proxy.py"]
