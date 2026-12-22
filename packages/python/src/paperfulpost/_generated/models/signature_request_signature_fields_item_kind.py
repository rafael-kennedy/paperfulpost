from enum import Enum

class SignatureRequestSignatureFieldsItemKind(str, Enum):
    DATE = "date"
    SIGN = "sign"

    def __str__(self) -> str:
        return str(self.value)
