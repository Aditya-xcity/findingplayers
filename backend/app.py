"""Entry point:  python app.py   (from the backend folder)"""
from app import create_app
from app.config import Config

app = create_app()

if __name__ == "__main__":
    # threaded dev server is fine for coursework; use waitress/gunicorn for real deployments
    app.run(host=Config.HOST, port=Config.PORT, debug=False, threaded=True)
