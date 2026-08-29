"""Job execution support shared by web dispatch and worker runners.

This package owns the application job domain: centralized state
transitions, dispatch, and (in later work packages) the runner and
handlers. Celery task shells stay in ``worker`` and delegate here.
"""
