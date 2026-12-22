from enum import Enum

class SignatureRequestSignatureFieldsItemResultType2Type1(str, Enum):
    ALTERNATIVE_METHOD = "alternative_method"
    BLANK = "blank"
    SIGNED = "signed"
    UNCLEAR = "unclear"

    def __str__(self) -> str:
        return str(self.value)
