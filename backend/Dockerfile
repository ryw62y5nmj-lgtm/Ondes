FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends libchromaprint-tools libavcodec59 libavformat59 libavutil57 libswresample4 libsamplerate0 libfftw3-single3 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN pip install --no-cache-dir 'essentia==2.1b6.dev1110' 'numpy<2'
COPY main.py music_intelligence.py ./
RUN useradd --create-home ondes
USER ondes
EXPOSE 8000
CMD ["uvicorn","main:app","--host","0.0.0.0","--port","8000"]
