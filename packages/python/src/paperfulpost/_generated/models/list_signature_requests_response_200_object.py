from enum import StrEnum

class ListSignatureRequestsResponse200Object(StrEnum):
    LIST = "list"

    def __str__(self) -> str:
        return str(self.value)
