from enum import Enum

class SignatureRequestObject(str, Enum):
    SIGNATURE_REQUEST = "signature_request"

    def __str__(self) -> str:
        return str(self.value)
