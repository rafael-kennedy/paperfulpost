from enum import StrEnum

class RequestLogObject(StrEnum):
    REQUEST_LOG = "request_log"

    def __str__(self) -> str:
        return str(self.value)
