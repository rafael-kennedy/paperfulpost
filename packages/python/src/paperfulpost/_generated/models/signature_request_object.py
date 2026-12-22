from enum import StrEnum

class SignatureRequestObject(StrEnum):
    SIGNATURE_REQUEST = "signature_request"

    def __str__(self) -> str:
        return str(self.value)
