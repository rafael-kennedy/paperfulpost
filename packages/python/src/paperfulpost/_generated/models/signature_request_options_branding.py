from enum import Enum

class SignatureRequestOptionsBranding(str, Enum):
    STANDARD = "standard"
    UNBRANDED = "unbranded"

    def __str__(self) -> str:
        return str(self.value)
