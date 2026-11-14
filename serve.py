#!/usr/bin/env python3
"""Serve this folder for development:  python3 serve.py [port]   (default port 8080)

Like `python3 -m http.server`, but every answer tells the browser to check with the server before
it uses its stored copy of a file again. Without that, a browser keeps running old copies of
changed scripts for hours. For the scripts of the web workers not even a hard reload helps: the
page then talks to an outdated worker and waits for answers that never come.
"""
import functools
import http.server
import os
import sys


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # "no-cache" means: keep a copy, but ask whether it is still current (answered with 304 if so)
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
    folder = os.path.dirname(os.path.abspath(__file__))
    with http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Handler, directory=folder)) as server:
        print(f'Stellarator field explorer at http://localhost:{port}   (Ctrl+C stops the server)')
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
